/**
 * Google's hardware attestation root certificates (PEM), which every Android phone's key
 * certificate chain ends at. Published by Google at https://android.googleapis.com/attestation/root
 * (see developer.android.com → Verifying hardware-backed key pairs with key attestation).
 *
 * Until they are added here (or in .env ANDROID_ATTESTATION_ROOTS), phones are recorded as
 * "not confirmed" and MOBILE_ATTESTATION=require would refuse every phone.
 */
export const GOOGLE_HARDWARE_ATTESTATION_ROOTS: string[] = [];
