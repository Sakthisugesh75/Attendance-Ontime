import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyAttestation } from "@/lib/mobile/attestation";
import { bodyHash, challengeBytes, challengeKey, checkSignedRequest, newChallenge, parseDevicePublicKey, signedPayload, SIGNATURE_SKEW_MS, keyChangePayload, verifyDeviceSignature } from "@/lib/mobile/device-key";

// ---------- A tiny DER writer, to build real certificates for the tests ----------
const len = (n: number) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
const tlv = (tag: number | Buffer, content: Buffer) => Buffer.concat([typeof tag === "number" ? Buffer.from([tag]) : tag, len(content.length), content]);
const seq = (...p: Buffer[]) => tlv(0x30, Buffer.concat(p));
const set = (...p: Buffer[]) => tlv(0x31, Buffer.concat(p));
const int = (n: number) => {
  const bytes: number[] = [];
  do {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  } while (n > 0);
  if (bytes[0]! & 0x80) bytes.unshift(0);
  return tlv(0x02, Buffer.from(bytes));
};
const enumerated = (n: number) => tlv(0x0a, Buffer.from([n]));
const octet = (b: Buffer) => tlv(0x04, b);
const bool = (b: boolean) => tlv(0x01, Buffer.from([b ? 0xff : 0]));
const bits = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
const oid = (s: string) => {
  const [a, b, ...rest] = s.split(".").map(Number);
  const out = [a! * 40 + b!];
  for (const n of rest) {
    const chunk: number[] = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
};
const name = (cn: string) => seq(set(seq(oid("2.5.4.3"), tlv(0x0c, Buffer.from(cn)))));
const time = (d: Date) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"));
/** Explicit context tag [n], including the high tags (704, 709) the attestation uses. */
const ctx = (n: number, content: Buffer) =>
  n < 31 ? tlv(0xa0 | n, content) : tlv(Buffer.from([0xbf, 0x80 | Math.floor(n / 128), n % 128]), content);

const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));
function certificate(opts: { subject: string; issuer: string; key: KeyObject; signer: KeyObject; extensions?: Buffer[] }) {
  const spki = opts.key.export({ type: "spki", format: "der" }) as Buffer;
  const tbs = seq(
    ctx(0, int(2)),
    int(Math.floor(Math.random() * 1e9)),
    ECDSA_SHA256,
    name(opts.issuer),
    seq(time(new Date("2020-01-01")), time(new Date("2045-01-01"))),
    name(opts.subject),
    spki,
    ...(opts.extensions ? [ctx(3, seq(...opts.extensions))] : []),
  );
  return seq(tbs, ECDSA_SHA256, bits(sign("sha256", tbs, opts.signer)));
}

const APP = "com.attendancedesk.app";
const DIGEST = "ab".repeat(32);
function keyDescription(o: { challenge: Buffer; level?: number; pkg?: string; digest?: string; locked?: boolean; bootState?: number }) {
  const appId = seq(set(seq(octet(Buffer.from(o.pkg ?? APP)), int(1))), set(octet(Buffer.from(o.digest ?? DIGEST, "hex"))));
  const rootOfTrust = seq(octet(Buffer.alloc(32)), bool(o.locked ?? true), enumerated(o.bootState ?? 0), octet(Buffer.alloc(32)));
  return seq(int(300), enumerated(o.level ?? 1), int(300), enumerated(o.level ?? 1), octet(o.challenge), octet(Buffer.alloc(0)), seq(ctx(709, octet(appId))), seq(ctx(704, rootOfTrust)));
}

/** basicConstraints: a certificate authority (critical) */
const CA = seq(oid("2.5.29.19"), bool(true), octet(seq(bool(true))));
const attestationExt = (o: Parameters<typeof keyDescription>[0]) => seq(oid("1.3.6.1.4.1.11129.2.1.17"), octet(keyDescription(o)));

function chain(o: Parameters<typeof keyDescription>[0]) {
  const root = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const device = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const rootCert = certificate({ subject: "Test root", issuer: "Test root", key: root.publicKey, signer: root.privateKey, extensions: [CA] });
  const leaf = certificate({ subject: "Android Keystore Key", issuer: "Test root", key: device.publicKey, signer: root.privateKey, extensions: [attestationExt(o)] });
  const pem = `-----BEGIN CERTIFICATE-----\n${rootCert.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----`;
  return { certs: [leaf.toString("base64"), rootCert.toString("base64")], rootPem: pem, device, publicKeyDer: device.publicKey.export({ type: "spki", format: "der" }) as Buffer };
}

// ---------- Tests ----------
const SECRET = "a-long-enough-test-secret-value";

describe("sign-in challenges", () => {
  const key = challengeKey(SECRET);
  it("accepts a fresh challenge once made, and gives its bytes", () => {
    const c = newChallenge(key, 1_000_000);
    expect(challengeBytes(c, key, 1_000_000 + 60_000)?.length).toBe(40);
  });
  it("refuses an expired, altered or foreign challenge", () => {
    const c = newChallenge(key, 1_000_000);
    expect(challengeBytes(c, key, 1_000_000 + 6 * 60_000)).toBeNull();
    const raw = Buffer.from(c, "base64url");
    raw[0] = raw[0]! ^ 1;
    expect(challengeBytes(raw.toString("base64url"), key, 1_000_000)).toBeNull();
    expect(challengeBytes(c, challengeKey("another-secret-of-enough-length"), 1_000_000)).toBeNull();
    expect(challengeBytes("short", key, 1_000_000)).toBeNull();
  });
});

describe("the phone's public key", () => {
  it("takes P-256 keys only", () => {
    const p256 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const p384 = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    expect(parseDevicePublicKey(p256)).not.toBeNull();
    expect(parseDevicePublicKey(p384)).toBeNull();
    expect(parseDevicePublicKey(rsa)).toBeNull();
    expect(parseDevicePublicKey("not a key")).toBeNull();
  });
});

describe("signed requests", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const now = 1_800_000_000_000;
  let n = 0;
  function request(o: { body?: string; path?: string; time?: number; nonce?: string; contentType?: string; signWith?: KeyObject; signedBody?: string } = {}) {
    const body = o.body ?? '{"kind":"in"}';
    const path = o.path ?? "/api/mobile/v1/punch";
    const time = String(o.time ?? now);
    const nonce = o.nonce ?? `nonce-${now}-${n++}-abcdefgh`;
    const multipart = (o.contentType ?? "").startsWith("multipart/");
    const payload = signedPayload({ method: "POST", path, time, nonce, bodyHash: multipart ? (o.signedBody ?? "multipart") : bodyHash(o.signedBody ?? body) });
    const signature = sign("sha256", Buffer.from(payload), o.signWith ?? privateKey).toString("base64");
    const headers = new Headers({ "x-device-time": time, "x-device-nonce": nonce, "x-device-signature": signature, "content-type": o.contentType ?? "application/json" });
    return { method: "POST", url: new URL(`https://example.com${path}`), headers, raw: Buffer.from(body), publicKey: pub, now };
  }

  it("accepts the phone's signature", () => {
    expect(checkSignedRequest(request())).toEqual({ ok: true });
    expect(checkSignedRequest(request({ path: "/api/mobile/v1/approvals?status=OPEN" }))).toEqual({ ok: true });
  });
  it("refuses another key, a changed body or a replay", () => {
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    expect(checkSignedRequest(request({ signWith: other }))).toEqual({ ok: false, reason: "bad-signature" });
    expect(checkSignedRequest(request({ body: '{"kind":"out"}', signedBody: '{"kind":"in"}' }))).toEqual({ ok: false, reason: "bad-signature" });
    const once = request({ nonce: "the-same-nonce-12345" });
    expect(checkSignedRequest(once)).toEqual({ ok: true });
    expect(checkSignedRequest(once)).toEqual({ ok: false, reason: "replayed" });
  });
  it("says so when the clock is off, the headers are missing or there is no key", () => {
    expect(checkSignedRequest(request({ time: now - SIGNATURE_SKEW_MS - 1 }))).toEqual({ ok: false, reason: "clock" });
    expect(checkSignedRequest({ ...request(), headers: new Headers() })).toEqual({ ok: false, reason: "missing" });
    expect(checkSignedRequest({ ...request(), publicKey: null })).toEqual({ ok: false, reason: "no-key" });
  });
  it("signs file uploads by their payload field", () => {
    const formPayload = '{"type":"LEAVE","reason":"Fever"}';
    const upload = (sent: string | null) => {
      const hash = bodyHash(formPayload);
      const r = request({ contentType: "multipart/form-data; boundary=x", body: "--x--", signedBody: `multipart:${hash}` });
      r.headers.set("x-device-payload-hash", hash);
      return { ...r, form: { payload: sent } };
    };
    expect(checkSignedRequest(upload(formPayload))).toEqual({ ok: true });
    // The form's payload was swapped on the way
    expect(checkSignedRequest(upload('{"type":"LEAVE","reason":"Other"}'))).toEqual({ ok: false, reason: "bad-signature" });
    expect(checkSignedRequest(upload(null))).toEqual({ ok: false, reason: "bad-signature" });
  });
  it("accepts older apps' plain multipart signature until that is switched off", () => {
    const old = () => request({ contentType: "multipart/form-data; boundary=x", body: "--x--" });
    expect(checkSignedRequest({ ...old(), requirePayloadHash: false })).toEqual({ ok: true });
    expect(checkSignedRequest({ ...old(), requirePayloadHash: true })).toEqual({ ok: false, reason: "bad-signature" });
  });
});

describe("hardware attestation", () => {
  const challenge = Buffer.from("c".repeat(40));
  const policy = (c: ReturnType<typeof chain>, extra: Partial<Parameters<typeof verifyAttestation>[1]> = {}) => ({
    challenge,
    publicKeyDer: c.publicKeyDer,
    roots: [c.rootPem],
    packageName: APP,
    signingDigests: [DIGEST],
    ...extra,
  });

  it("verifies a hardware key from the official app on a locked phone", () => {
    const c = chain({ challenge });
    expect(verifyAttestation(c.certs, policy(c))).toMatchObject({ verified: true, level: "tee" });
    const strong = chain({ challenge, level: 2 });
    expect(verifyAttestation(strong.certs, policy(strong))).toMatchObject({ verified: true, level: "strongbox" });
  });

  it("explains each failure", () => {
    const c = chain({ challenge });
    expect(verifyAttestation(c.certs, policy(c, { challenge: Buffer.from("d".repeat(40)) })).note).toMatch(/this sign-in/);
    expect(verifyAttestation(c.certs, policy(c, { roots: [] })).note).toMatch(/root certificates aren't installed/);
    expect(verifyAttestation(c.certs, policy(c, { roots: [chain({ challenge }).rootPem] })).note).toMatch(/Google's hardware root/);
    expect(verifyAttestation(c.certs, policy(c, { packageName: "com.other.app" })).note).toMatch(/different app/);
    expect(verifyAttestation(c.certs, policy(c, { signingDigests: ["cd".repeat(32)] })).note).toMatch(/company's key/);
    expect(verifyAttestation(c.certs, policy(c, { publicKeyDer: chain({ challenge }).publicKeyDer })).note).toMatch(/different key/);
    for (const r of [
      verifyAttestation(chain({ challenge, level: 0 }).certs, policy(c)),
      verifyAttestation([], policy(c)),
      verifyAttestation(["bm90IGEgY2VydA=="], policy(c)),
    ])
      expect(r.verified).toBe(false);
  });

  it("flags a rooted phone (unlocked bootloader)", () => {
    const unlocked = chain({ challenge, locked: false, bootState: 2 });
    const r = verifyAttestation(unlocked.certs, policy(unlocked));
    expect(r).toMatchObject({ verified: false });
    expect(r.note).toMatch(/bootloader is unlocked/);
  });

  it("refuses a certificate signed by a phone's own key instead of a certificate authority", () => {
    // A real phone's key certificate (genuine chain) used to sign a made-up one that claims anything
    const real = chain({ challenge: Buffer.from("x".repeat(40)) });
    const fake = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const forged = certificate({
      subject: "Android Keystore Key",
      issuer: "Android Keystore Key",
      key: fake.publicKey,
      signer: real.device.privateKey,
      extensions: [attestationExt({ challenge, level: 2 })],
    });
    const publicKeyDer = fake.publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const r = verifyAttestation([forged.toString("base64"), ...real.certs], { ...policy(real), publicKeyDer });
    expect(r.verified).toBe(false);
    expect(r.note).toMatch(/chain is broken/);
  });

  it("in require mode, needs the app's signing key to be configured", () => {
    const c = chain({ challenge });
    expect(verifyAttestation(c.certs, policy(c, { signingDigests: [], requireDigest: true })).note).toMatch(/ANDROID_SIGNING_CERT_SHA256/);
    expect(verifyAttestation(c.certs, policy(c, { signingDigests: [] })).verified).toBe(true);
  });

  it("refuses a broken chain", () => {
    const a = chain({ challenge });
    const b = chain({ challenge });
    expect(verifyAttestation([a.certs[0]!, b.certs[1]!], policy(a, { roots: [b.rootPem] })).note).toMatch(/chain is broken/);
  });
});

describe("changing the phone's key", () => {
  it("is proven only by the previous key, for this sign-in's challenge", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const proof = sign("sha256", Buffer.from(keyChangePayload("challenge-one")), privateKey).toString("base64");
    expect(verifyDeviceSignature(pub, keyChangePayload("challenge-one"), proof)).toBe(true);
    expect(verifyDeviceSignature(pub, keyChangePayload("challenge-two"), proof)).toBe(false);
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    expect(verifyDeviceSignature(other, keyChangePayload("challenge-one"), proof)).toBe(false);
  });
});
