export type SignalKind = "offer" | "answer" | "ice_candidate" | "challenge" | "proof" | "bye";

export interface Signal {
  to: string;
  from: string;
  kind: SignalKind;
  payload: string;
}

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export const SIGNAL_KINDS: SignalKind[];
export const CHANNELS: { label: string; lossy: boolean }[];

export function defaultIceServers(): IceServer[];
export function makeSignal(to: string, from: string, kind: SignalKind, payload: string): Signal;
export function parseSignal(value: unknown): Signal | null;
export function signalUrl(base: string, inbox: string): string;
export function dataChannelInit(label: string): RTCDataChannelInit;
export const SIGNING_CONTEXT: string;
export function signingMessage(nonce: string): Uint8Array;
export function toBase64(bytes: Uint8Array): string;
export function makeProof(publicKeyBase64: string, nonce: string, signatureBase64: string): {
  public_key: string;
  nonce: string;
  signature: string;
};
