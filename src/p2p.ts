//! Direct browser ↔ engine transport over WebRTC DataChannels.
//!
//! The signaling Worker is used only to exchange SDP and the pairing handshake
//! during setup — the same mailbox the Rust engine uses. Once a DataChannel is
//! open, every application byte travels directly between the two peers. The
//! browser's own `RTCPeerConnection` and `SubtleCrypto` do the ICE/DTLS and
//! Ed25519 work, so there is no new dependency.
//!
//! The browser is the offerer: it creates the four channels, offers, answers
//! the engine's pairing challenge with a signed proof, then resolves once the
//! channels are open. An unpaired key is refused by the engine before SDP is
//! answered.

import {
  CHANNELS,
  defaultIceServers,
  makeSignal,
  parseSignal,
  dataChannelInit,
  signingMessage,
  toBase64,
  makeProof,
  type IceServer,
  type Signal,
  type SignalKind,
} from './p2p-core'

export type { Signal, SignalKind, IceServer } from './p2p-core'

export interface P2POptions {
  /** Base URL of the signaling Worker. */
  signalUrl: string
  /** This browser's inbox id (base64 Ed25519 public key). */
  inbox: string
  /** The engine's inbox id. */
  engineInbox: string
  /** Ed25519 key pair used to sign the pairing challenge. */
  identity: CryptoKeyPair
  /** Optional bearer token for the signaling endpoints. */
  token?: string
  /** STUN/TURN servers; defaults to a public STUN server. */
  iceServers?: IceServer[]
  pollMs?: number
  pollAttempts?: number
}

export interface P2PConnection {
  channels: Map<string, RTCDataChannel>
  sendText(label: string, text: string): void
  sendBinary(label: string, bytes: Uint8Array<ArrayBuffer>): void
  close(): void
}

/** Generate (or load) the browser's Ed25519 identity. Store the returned
 *  public key in the engine's allowlist to pair this browser. */
export async function generateIdentity(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
}

/** The base64 inbox id for an identity — put this in the engine allowlist. */
export async function identityInbox(identity: CryptoKeyPair): Promise<string> {
  const raw = await crypto.subtle.exportKey('raw', identity.publicKey)
  return toBase64(new Uint8Array(raw))
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function postSignal(base: string, signal: Signal, token?: string): Promise<void> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${base.replace(/\/+$/, '')}/signal`, {
    method: 'POST', headers, body: JSON.stringify(signal),
  })
  if (!res.ok) throw new Error(`signaling send failed: HTTP ${res.status}`)
}

async function pollSignals(base: string, inbox: string, token?: string): Promise<Signal[]> {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  const root = base.replace(/\/+$/, '')
  const res = await fetch(`${root}/signal?to=${encodeURIComponent(inbox)}`, { headers })
  if (!res.ok) throw new Error(`signaling poll failed: HTTP ${res.status}`)
  const body: unknown = await res.json()
  if (!Array.isArray(body)) return []
  return body.map(parseSignal).filter((value): value is Signal => value !== null)
}

async function awaitKind(base: string, inbox: string, kind: SignalKind, opts: P2POptions): Promise<Signal> {
  const interval = opts.pollMs ?? 300
  const attempts = opts.pollAttempts ?? 100
  for (let i = 0; i < attempts; i++) {
    for (const message of await pollSignals(base, inbox, opts.token)) {
      if (message.kind === kind) return message
    }
    await sleep(interval)
  }
  throw new Error(`timed out waiting for ${kind}`)
}

/** Establish a direct connection to the engine. */
export async function connect(opts: P2POptions): Promise<P2PConnection> {
  const base = opts.signalUrl.replace(/\/+$/, '')
  const peer = new RTCPeerConnection({ iceServers: opts.iceServers ?? defaultIceServers() })

  const channels = new Map<string, RTCDataChannel>()
  let opened = 0
  let signalOpen: () => void = () => {}
  const ready = new Promise<void>((resolve) => { signalOpen = resolve })

  // The browser offers and creates the channels itself, so `ondatachannel`
  // never fires for them — the handles come back from createDataChannel.
  for (const channel of CHANNELS) {
    const dc = peer.createDataChannel(channel.label, dataChannelInit(channel.label))
    channels.set(channel.label, dc)
    dc.onopen = () => {
      opened += 1
      if (opened === CHANNELS.length) signalOpen()
    }
  }

  await peer.setLocalDescription(await peer.createOffer())
  // Non-trickle: wait for ICE gathering, then the SDP carries all candidates.
  await new Promise<void>((resolve) => {
    if (peer.iceGatheringState === 'complete') return resolve()
    const done = () => {
      if (peer.iceGatheringState === 'complete') {
        peer.removeEventListener('icegatheringstatechange', done)
        resolve()
      }
    }
    peer.addEventListener('icegatheringstatechange', done)
  })
  await postSignal(
    base,
    makeSignal(opts.engineInbox, opts.inbox, 'offer', peer.localDescription?.sdp ?? ''),
    opts.token,
  )

  // The engine challenges us; prove possession of the paired key.
  const challenge = await awaitKind(base, opts.inbox, 'challenge', opts)
  const message = signingMessage(challenge.payload)
  const signature = await crypto.subtle.sign('Ed25519', opts.identity.privateKey, message.buffer as ArrayBuffer)
  const proof = makeProof(opts.inbox, challenge.payload, toBase64(new Uint8Array(signature)))
  await postSignal(
    base,
    makeSignal(opts.engineInbox, opts.inbox, 'proof', JSON.stringify(proof)),
    opts.token,
  )

  // An unpaired key is never answered: this throws on timeout.
  const answer = await awaitKind(base, opts.inbox, 'answer', opts)
  await peer.setRemoteDescription({ type: 'answer', sdp: answer.payload })

  await ready
  return {
    channels,
    sendText(label, text) {
      const dc = channels.get(label)
      if (!dc || dc.readyState !== 'open') throw new Error(`channel ${label} is not open`)
      dc.send(text)
    },
    sendBinary(label, bytes) {
      const dc = channels.get(label)
      if (!dc || dc.readyState !== 'open') throw new Error(`channel ${label} is not open`)
      dc.send(bytes)
    },
    close() { peer.close() },
  }
}

export { dataChannelInit }
