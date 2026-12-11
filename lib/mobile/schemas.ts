import { z } from "zod";

/** Request bodies of the mobile API (shared with the app's own checks where useful). */

export const deviceSchema = z.object({
  /** Random id the app made on install: letters, digits, dashes */
  installId: z.string().trim().regex(/^[A-Za-z0-9-]{16,64}$/, "Reinstall the app and try again"),
  platform: z.enum(["android", "ios"]),
  model: z.string().trim().max(60).nullish(),
  os: z.string().trim().max(40).nullish(),
  appVersion: z.string().trim().max(20).nullish(),
});

const UPDATE_APP = "Update the app and try again.";

export const mobileLoginSchema = deviceSchema.extend({
  identifier: z.string().trim().min(3, "Enter your phone number, email or username").max(191),
  password: z.string().min(1, "Enter your password").max(200),
  /** From POST /auth/challenge: the phone put it into its new key's certificate */
  challenge: z.string({ error: UPDATE_APP }).regex(/^[A-Za-z0-9_-]{50,60}$/, UPDATE_APP),
  /** The new hardware key (P-256, base64 SPKI) */
  publicKey: z.string({ error: UPDATE_APP }).min(80, UPDATE_APP).max(200, UPDATE_APP),
  /** The key's certificate chain from the phone's hardware (base64 DER, leaf first); empty when the phone can't make one */
  attestation: z.array(z.string().max(12_000)).max(8).default([]),
  /**
   * Signing in again while this phone is still signed in: the previous hardware key's signature
   * over the new sign-in (lib/mobile/device-key.ts keyChangePayload), proving it's the same app.
   */
  previousKeyProof: z.string().max(200).optional(),
  /** Two-step sign-in: the authenticator code or a recovery code, sent once the server answered "two_step" */
  code: z.string().trim().max(20).optional(),
});

export const refreshSchema = z.object({
  refreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  installId: deviceSchema.shape.installId,
});

export const punchBodySchema = z.object({
  kind: z.enum(["in", "out"]),
  location: z.object({ lat: z.number(), lng: z.number(), accuracy: z.number() }).nullish(),
  /** data:image/jpeg;base64,… when the company asks for a selfie */
  selfie: z.string().max(480_000, "Selfie is too large").nullish(),
  /** The phone reported this location as fake (a mock-location app) */
  mocked: z.boolean().optional(),
});

export const monthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
