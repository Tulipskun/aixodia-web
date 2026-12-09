// Pure, browser-agnostic helpers for the WebRTC signaling handshake, shared by
// the transport (src/p2p.ts) and the Node test suite. No RTCPeerConnection here:
// this module only shapes the messages that go through the signaling mailbox.

/** @typedef {'offer' | 'answer' | 'ice_candidate' | 'challenge' | 'proof' | 'bye'} SignalKind */

export const SIGNAL_KINDS = [
  "offer", "answer", "ice_candidate", "challenge", "proof", "bye"
];

/** The DataChannels the engine opens, and which are lossy. */
export const CHANNELS = [
  { label: "rpc", lossy: false },
  { label: "term", lossy: false },
  { label: "screen", lossy: true },
  { label: "files", lossy: false }
];

/** Default STUN when the operator configures none. Symmetric NAT needs TURN. */
export function defaultIceServers() {
  return [{ urls: ["stun:stun.l.google.com:19302"] }];
}

/**
 * Build a signal envelope. Kept here so the browser and the Rust engine agree
 * on the exact wire shape, and so a malformed envelope cannot be sent.
 */
export function makeSignal(to, from, kind, payload) {
  if (typeof to !== "string" || !to.trim()) throw new Error("signal recipient is required");
  if (typeof from !== "string" || !from.trim()) throw new Error("signal sender is required");
  if (!SIGNAL_KINDS.includes(kind)) throw new Error(`unknown signal kind: ${kind}`);
  if (typeof payload !== "string") throw new Error("signal payload must be a string");
  return { to, from, kind, payload };
}

/** Parse and validate a signal received from the mailbox. */
export function parseSignal(value) {
  if (!value || typeof value !== "object") return null;
  if (!SIGNAL_KINDS.includes(value.kind)) return null;
  if (typeof value.to !== "string" || typeof value.from !== "string") return null;
  if (typeof value.payload !== "string") return null;
  return { to: value.to, from: value.from, kind: value.kind, payload: value.payload };
}

/** URL for polling a recipient's inbox. */
export function signalUrl(base, inbox) {
  const root = String(base || "").replace(/\/+$/, "");
  return `${root}/signal?to=${encodeURIComponent(inbox)}`;
}

/** Domain separator must match aixodia-p2p::pairing SIGNING_CONTEXT. */
export const SIGNING_CONTEXT = "aixodia-p2p-pairing-v1";

/** The bytes the phone signs: context followed by the raw nonce bytes. */
export function signingMessage(nonce) {
  const context = new TextEncoder().encode(SIGNING_CONTEXT);
  const raw = new TextEncoder().encode(nonce);
  const out = new Uint8Array(context.length + raw.length);
  out.set(context, 0);
  out.set(raw, context.length);
  return out;
}

/** base64-encode raw bytes (Node and browser compatible). */
export function toBase64(bytes) {
  if (typeof btoa === "function") {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  return Buffer.from(bytes).toString("base64");
}

/** Encode a PairingProof exactly as the engine's serde expects. */
export function makeProof(publicKeyBase64, nonce, signatureBase64) {
  return { public_key: publicKeyBase64, nonce, signature: signatureBase64 };
}

/** The DataChannel init a browser passes to createDataChannel for a label. */
export function dataChannelInit(label) {
  const channel = CHANNELS.find((item) => item.label === label);
  if (!channel) throw new Error(`unknown channel: ${label}`);
  return channel.lossy
    ? { ordered: false, maxRetransmits: 0 }
    : { ordered: true };
}
