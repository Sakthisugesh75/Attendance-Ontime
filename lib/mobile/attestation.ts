/**
 * Android key attestation (no database; unit-tested).
 *
 * When the app signs in it makes a new signing key inside the phone's secure hardware (the TEE or
 * StrongBox chip), which can never be copied out. The phone's hardware certifies that key with a
 * certificate chain ending at Google's hardware attestation root. Reading the first certificate's
 * attestation extension tells the server, from the hardware itself:
 *   - the key really is in secure hardware (not software that a script could imitate),
 *   - it was made for this sign-in (the server's one-time challenge),
 *   - which app made it (package name + the app's signing certificate: an edited app can't pass),
 *   - whether the phone's bootloader is locked (unlocked = rooted or modified phone).
 * No Google account or network call is needed: only Google's published root certificates.
 */
import { X509Certificate } from "node:crypto";
import { derChildren, derInt, derOid, derTagged, readDer, type DerNode } from "./der";

const KEY_DESCRIPTION_OID = "1.3.6.1.4.1.11129.2.1.17";
const TAG_ROOT_OF_TRUST = 704;
const TAG_APPLICATION_ID = 709;

export type KeyLevel = "strongbox" | "tee" | "software" | "none";

export interface AttestationResult {
  /** Every check passed: hardware key, this sign-in, the official app, a locked phone, Google's root */
  verified: boolean;
  level: KeyLevel;
  /** Plain words for HR: what was checked, or the first thing that failed */
  note: string;
}

export interface AttestationPolicy {
  /** The one-time challenge bytes the phone put into the key */
  challenge: Buffer;
  /** The key the app presented (SPKI DER): the chain must certify exactly this key */
  publicKeyDer: Buffer;
  /** Google's hardware attestation root certificates (PEM) */
  roots: string[];
  /** The app's package name, e.g. com.attendancedesk.app */
  packageName: string;
  /** SHA-256 of the app's signing certificate(s), hex; empty = not checked */
  signingDigests: string[];
  /** "require" mode: without signingDigests the official app can't be confirmed, so that fails too */
  requireDigest?: boolean;
  now?: Date;
}

export interface KeyDescription {
  securityLevel: number;
  challenge: Buffer;
  packages: string[];
  signatureDigests: string[];
  /** null when the hardware didn't report it */
  bootLocked: boolean | null;
  bootState: number | null;
}

/** The value of a certificate extension (DER of the extension's OCTET STRING contents), or null. */
export function certificateExtension(certDer: Buffer, oid: string): Buffer | null {
  const tbs = derChildren(readDer(certDer).node)[0];
  if (!tbs) return null;
  const extensions = derChildren(tbs).find((c) => c.cls === 2 && c.tag === 3);
  if (!extensions) return null;
  for (const ext of derChildren(derChildren(extensions)[0]!)) {
    const parts = derChildren(ext);
    if (parts[0]?.tag === 6 && derOid(parts[0]) === oid) return parts[parts.length - 1]!.value;
  }
  return null;
}

/** Reads the attestation KeyDescription (Android Keystore / KeyMint schema). */
export function parseKeyDescription(ext: Buffer): KeyDescription {
  const f = derChildren(readDer(ext).node);
  if (f.length < 8) throw new Error("attestation: short key description");
  const softwareEnforced = f[6]!;
  const hardwareEnforced = f[7]!;

  let packages: string[] = [];
  let signatureDigests: string[] = [];
  const appId = derTagged(softwareEnforced, TAG_APPLICATION_ID) ?? derTagged(hardwareEnforced, TAG_APPLICATION_ID);
  if (appId) {
    const [infos, digests] = derChildren(readDer(appId.value).node) as [DerNode | undefined, DerNode | undefined];
    packages = infos ? derChildren(infos).map((p) => derChildren(p)[0]!.value.toString("utf8")) : [];
    signatureDigests = digests ? derChildren(digests).map((d) => d.value.toString("hex")) : [];
  }

  let bootLocked: boolean | null = null;
  let bootState: number | null = null;
  const rootOfTrust = derTagged(hardwareEnforced, TAG_ROOT_OF_TRUST);
  if (rootOfTrust) {
    const r = derChildren(rootOfTrust);
    bootLocked = r[1] ? r[1].value[0] !== 0 : null;
    bootState = r[2] ? derInt(r[2]) : null;
  }

  return { securityLevel: derInt(f[1]!), challenge: Buffer.from(f[4]!.value), packages, signatureDigests, bootLocked, bootState };
}

const spki = (cert: X509Certificate) => cert.publicKey.export({ type: "spki", format: "der" }) as Buffer;
const normalDigest = (hex: string) => hex.replace(/[^0-9a-f]/gi, "").toLowerCase();

/** Checks the chain and the attestation. Never throws: a bad chain is a result with a reason. */
export function verifyAttestation(chainBase64: string[], policy: AttestationPolicy): AttestationResult {
  if (!chainBase64.length) return { verified: false, level: "none", note: "The phone gave no hardware certificate." };
  try {
    const now = policy.now ?? new Date();
    const certs = chainBase64.map((b) => new X509Certificate(Buffer.from(b, "base64")));
    if (!spki(certs[0]!).equals(policy.publicKeyDer)) return { verified: false, level: "none", note: "The certificate is for a different key." };
    for (let i = 0; i < certs.length; i++) {
      const issuer = certs[i + 1] ?? certs[i]!;
      if (!certs[i]!.verify(issuer.publicKey)) return { verified: false, level: "none", note: "The certificate chain is broken." };
      // Every certificate above the phone's key must be a certificate authority that issued the one
      // below it, and only the phone's key certificate may carry attestation data. Otherwise any real
      // phone's ordinary hardware key could sign a made-up certificate claiming anything.
      if (i > 0) {
        if (!certs[i]!.ca || !certs[i - 1]!.checkIssued(certs[i]!)) return { verified: false, level: "none", note: "The certificate chain is broken." };
        if (certificateExtension(certs[i]!.raw, KEY_DESCRIPTION_OID)) return { verified: false, level: "none", note: "The certificate chain is broken." };
      }
      // Only the issuing certificates' dates matter: the phone's own key certificate often carries placeholder dates.
      if (i > 0 && new Date(certs[i]!.validTo) < now) return { verified: false, level: "none", note: "A certificate in the chain has expired." };
    }

    const ext = certificateExtension(certs[0]!.raw, KEY_DESCRIPTION_OID);
    if (!ext) return { verified: false, level: "none", note: "The certificate has no hardware attestation." };
    const desc = parseKeyDescription(ext);
    const level: KeyLevel = desc.securityLevel === 2 ? "strongbox" : desc.securityLevel === 1 ? "tee" : "software";

    const root = spki(certs[certs.length - 1]!);
    const trusted = policy.roots.some((pem) => spki(new X509Certificate(pem)).equals(root));
    const digests = policy.signingDigests.map(normalDigest).filter(Boolean);

    const problem = !desc.challenge.equals(policy.challenge)
      ? "The certificate wasn't made for this sign-in."
      : level === "software"
        ? "The key is kept in software, not in the phone's secure hardware (an emulator or an unsupported phone)."
        : !policy.roots.length
          ? "Google's root certificates aren't installed on the server yet, so the phone's certificate can't be confirmed."
          : !trusted
            ? "The certificate doesn't come from Google's hardware root."
            : !desc.packages.includes(policy.packageName)
              ? "The key was made by a different app."
              : digests.length && !desc.signatureDigests.some((d) => digests.includes(d))
                ? "The app isn't signed with the company's key (a modified or unofficial copy)."
                : desc.bootLocked === false || (desc.bootState !== null && desc.bootState !== 0)
                  ? "The phone's bootloader is unlocked (a rooted or modified phone)."
                  : desc.bootLocked === null && desc.bootState === null
                    ? "The phone didn't say whether its bootloader is locked."
                    : policy.requireDigest && !digests.length
                      ? "The server doesn't know the app's signing key yet (ANDROID_SIGNING_CERT_SHA256), so the official app can't be confirmed."
                      : null;

    return {
      verified: !problem,
      level,
      note: problem ?? `Hardware key in the phone's ${level === "strongbox" ? "StrongBox chip" : "secure area"}, confirmed by Google's root${digests.length ? ", official app" : ""}.`,
    };
  } catch {
    return { verified: false, level: "none", note: "The hardware certificate couldn't be read." };
  }
}
