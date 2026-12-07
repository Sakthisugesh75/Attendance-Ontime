import { headers } from "next/headers";
import { writeAudit } from "@/lib/audit";
import { ok } from "@/lib/mobile/api";
import { bearerClaims, signOutDevice } from "@/lib/mobile/devices";

/** POST /api/mobile/v1/auth/logout: signs this phone out. It stays the person's registered phone (see signOutDevice). */
export async function POST() {
  const claims = await bearerClaims((await headers()).get("authorization"));
  if (claims) {
    await signOutDevice(claims.did);
    await writeAudit({ actorId: claims.uid, action: "LOGOUT", entity: "MobileDevice", entityId: claims.did, after: { via: "mobile app" } });
  }
  return ok({ ok: true });
}
