import bcrypt from "bcryptjs";

/**
 * Password hashing in one place. bcrypt with cost 12 (OWASP: at least 10; 12 takes about a quarter
 * of a second here, slow for guessing, fine for signing in). Hashes made with a lower cost are
 * upgraded on the next successful sign-in (see `needsRehash`).
 */
export const BCRYPT_COST = 12;

/** bcrypt reads only the first 72 bytes; longer passwords are refused when they are set. */
export const MAX_PASSWORD_BYTES = 72;

/**
 * A cost-12 hash of a throwaway string, compared against when the account doesn't exist or is
 * locked, so the answer takes as long as a real check and doesn't reveal which names exist.
 */
export const DUMMY_HASH = "$2b$12$aSCRT07CvhTe5UYRJ/KKyOm8lVqWPd.C5Gt1Yl5H5GmFWeNk8yKU.";

export const hashPassword = (password: string) => bcrypt.hash(password, BCRYPT_COST);

export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

/** True for a stored hash made with a lower cost than today's. */
export function needsRehash(hash: string): boolean {
  try {
    return bcrypt.getRounds(hash) < BCRYPT_COST;
  } catch {
    return false;
  }
}
