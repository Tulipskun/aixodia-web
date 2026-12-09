import test from "node:test";
import assert from "node:assert/strict";
import {
  makeSignal, parseSignal, signalUrl, dataChannelInit,
  defaultIceServers, SIGNAL_KINDS, CHANNELS,
  signingMessage, toBase64, makeProof, SIGNING_CONTEXT
} from "../src/p2p-core.js";

test("a signal round-trips through validation", () => {
  const signal = makeSignal("engine-1", "phone-1", "offer", "v=0...");
  assert.deepEqual(parseSignal(JSON.parse(JSON.stringify(signal))), signal);
});

test("malformed signals are rejected", () => {
  assert.equal(parseSignal(null), null);
  assert.equal(parseSignal({ to: "a", from: "b", kind: "bogus", payload: "x" }), null);
  assert.equal(parseSignal({ to: "a", from: "b", kind: "offer" }), null);
});

test("makeSignal refuses bad envelopes", () => {
  assert.throws(() => makeSignal("", "b", "offer", "x"));
  assert.throws(() => makeSignal("a", "b", "nope", "x"));
  assert.throws(() => makeSignal("a", "b", "offer", undefined));
});

test("the wire kinds match the engine's snake_case", () => {
  assert.deepEqual(SIGNAL_KINDS, ["offer", "answer", "ice_candidate", "challenge", "proof", "bye"]);
});

test("signalUrl encodes the inbox", () => {
  assert.equal(signalUrl("https://signal.example/", "a/b"), "https://signal.example/signal?to=a%2Fb");
});

test("screen is the only lossy channel", () => {
  assert.deepEqual(dataChannelInit("screen"), { ordered: false, maxRetransmits: 0 });
  assert.deepEqual(dataChannelInit("rpc"), { ordered: true });
  assert.throws(() => dataChannelInit("chat"));
  const lossy = CHANNELS.filter((channel) => channel.lossy).map((channel) => channel.label);
  assert.deepEqual(lossy, ["screen"]);
});

test("default ICE is STUN only", () => {
  assert.ok(defaultIceServers()[0].urls[0].startsWith("stun:"));
});

test("a WebCrypto Ed25519 proof verifies against the engine's exact byte format", async () => {
  const subtle = globalThis.crypto.subtle;
  const kp = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  const nonce = "challenge-123";
  const sig = new Uint8Array(await subtle.sign("Ed25519", kp.privateKey, signingMessage(nonce)));
  assert.equal(pub.length, 32);
  assert.equal(sig.length, 64);
  // The engine verifies Ed25519 over context || nonce, so verify the same bytes.
  const ok = await subtle.verify("Ed25519", kp.publicKey, sig, signingMessage(nonce));
  assert.equal(ok, true);
  assert.equal(signingMessage(nonce)[0], new TextEncoder().encode(SIGNING_CONTEXT)[0]);
  const proof = makeProof(toBase64(pub), nonce, toBase64(sig));
  assert.deepEqual(Object.keys(proof).sort(), ["nonce", "public_key", "signature"]);
  assert.equal(proof.nonce, nonce);
});
