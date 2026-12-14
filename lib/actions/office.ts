"use server";

import { z } from "zod";
import { OFFICE_CHECK_MINUTES } from "@/lib/access/office";
import { officesFor } from "@/lib/access/office-gate";
import { requestIp, writeAudit } from "@/lib/audit";
import { placeAt } from "@/lib/branch-rules";
import { recordOfficeSighting } from "@/lib/office-sightings";
import { prisma } from "@/lib/prisma";
import { hitRateLimit } from "@/lib/rate-limit";
import { actionUser, Forbidden } from "@/lib/session";

/** Rougher than this (desktop Wi-Fi guesses), a location can't place anyone at an office. */
const MAX_ACCURACY_M = 1000;

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000),
  /** The phone reports the location came from a fake-location app (same flag the punch check refuses). */
  mocked: z.boolean().optional(),
});

export type OfficeCheckResult =
  | { ok: true; atOffice: true; branch: string | null; changed: boolean }
  | { ok: true; atOffice: false; reason: "far" | "rough" | "network-only" | "mocked"; message: string; changed: boolean }
  | { ok: true; free: true }
  | { ok: false; error: string };

const formatMeters = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);

/**
 * The app reports where an office-only person is (every few minutes while it's open). Inside one
 * of their offices, full access for the next OFFICE_CHECK_MINUTES; outside, self-service only.
 * The location comes from the device, so this keeps honest people honest rather than proving anything.
 */
export async function reportOfficeLocation(input: unknown): Promise<OfficeCheckResult> {
  try {
    const user = await actionUser();
    // Not office-only, WFH today, an exception, … : nothing to check.
    if (user.office.mode === "free") return { ok: true, free: true };
    const parsed = locationSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "That location couldn't be read. Try again." };
    if (hitRateLimit(`office-check:${user.id}`, 6, 60_000)) return { ok: false, error: "Checking too often. Wait a minute." };

    const loc = parsed.data;
    const now = new Date();
    const wasIn = user.office.mode === "office";

    // A phone that reports its location is faked (mock-location app) is turned away, the same flag
    // the punch check refuses (app/api/mobile/v1/punch), and dropped back to self-service right away.
    // Like the GPS trust above, this catches the common cheat, not a modified app that hides the flag.
    if (loc.mocked) {
      await prisma.user.update({ where: { id: user.id }, data: { officeCheckedAt: now, officeOkUntil: null } });
      await writeAudit({ actorId: user.id, action: "OFFICE_REFUSED", entity: "User", entityId: user.id, after: { reason: "fake location app" } });
      return { ok: true, atOffice: false, reason: "mocked", message: "Your phone is using a fake location app. Turn it off in Developer options, then check again.", changed: wasIn };
    }

    const offices = await officesFor(user.employeeId);
    // Only the location here: being on the office Wi-Fi already counts before this is called.
    const placed = loc.accuracy <= MAX_ACCURACY_M ? placeAt(null, loc, offices) : null;
    const inside = !!placed?.ok;

    await prisma.user.update({
      where: { id: user.id },
      data: { officeCheckedAt: now, officeOkUntil: inside ? new Date(now.getTime() + OFFICE_CHECK_MINUTES * 60_000) : null },
    });
    // Log arriving and leaving, not every check.
    if (inside !== wasIn) {
      await writeAudit({
        actorId: user.id,
        action: inside ? "OFFICE_ARRIVED" : "OFFICE_LEFT",
        entity: "User",
        entityId: user.id,
        after: { lat: loc.lat, lng: loc.lng, accuracy: Math.round(loc.accuracy), ...(placed?.ok && placed.branch && { branch: placed.branch.name }) },
      });
    }

    if (inside && placed.ok && placed.via === "gps" && placed.branch && user.employeeId) {
      await recordOfficeSighting({ branchId: placed.branch.id, employeeId: user.employeeId, ip: await requestIp() });
    }
    if (inside) return { ok: true, atOffice: true, branch: placed.ok ? (placed.branch?.name ?? null) : null, changed: !wasIn };
    if (!placed) {
      return {
        ok: true,
        atOffice: false,
        reason: "rough",
        message: `Your location is only accurate to about ${formatMeters(Math.round(loc.accuracy))}. Turn on GPS or use your phone, then check again.`,
        changed: wasIn,
      };
    }
    if (placed.ok === false && placed.reason !== "far") {
      return { ok: true, atOffice: false, reason: "network-only", message: "Your office is recognised by its Wi-Fi. Connect to it, then check again.", changed: wasIn };
    }
    const far = placed as Extract<typeof placed, { reason: "far" }>;
    return {
      ok: true,
      atOffice: false,
      reason: "far",
      message: `You're about ${formatMeters(far.distance)} from ${far.nearest.name}.`,
      changed: wasIn,
    };
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    console.error("reportOfficeLocation failed", err);
    return { ok: false, error: "Couldn't check your location. Try again." };
  }
}
