import "server-only";
import { permissionHolders } from "@/lib/access/recipients";
import { notifyUsers } from "@/lib/notifications";
import { networkFor, networkListed, splitEntries, SUGGEST_DAYS, SUGGEST_MIN_PEOPLE, suggestNetworks, type NetworkSuggestion } from "@/lib/office-network";
import { prisma } from "@/lib/prisma";
import { addDays, dbToYmd, istDate, ymdToDb } from "@/lib/time";

/**
 * Keeps the office Wi-Fi list working when the internet provider changes the office's address.
 * A punch that GPS placed inside an office tells us the address that office has right now; once
 * a few different people show the same unlisted one, admins are asked (once) to add it.
 * Never adds anything by itself, and never stops a punch if it fails.
 */
export async function recordOfficeSighting(input: { branchId: number; employeeId: number; ip: string | null }): Promise<void> {
  try {
    const network = networkFor(input.ip);
    if (!network) return;
    const branch = await prisma.branch.findUnique({ where: { id: input.branchId }, select: { name: true, officeIps: true, ignoredIps: true } });
    if (!branch || networkListed(network, branch.officeIps) || splitEntries(branch.ignoredIps).includes(network)) return;

    const today = istDate();
    const { count } = await prisma.officeNetworkSighting.createMany({
      data: [{ branchId: input.branchId, network, employeeId: input.employeeId, day: ymdToDb(today) }],
      skipDuplicates: true,
    });
    if (!count) return; // Already seen from this person today.

    // Tell admins the moment it becomes a suggestion (exactly at the threshold, so only once).
    const people = await prisma.officeNetworkSighting.findMany({
      where: { branchId: input.branchId, network, day: { gte: ymdToDb(addDays(today, -(SUGGEST_DAYS - 1))) } },
      distinct: ["employeeId"],
      select: { employeeId: true },
    });
    if (people.length !== SUGGEST_MIN_PEOPLE) return;
    const admins = (await permissionHolders("settings.manage")).map((h) => h.userId);
    await notifyUsers(admins, {
      title: `New office network seen at ${branch.name}`,
      body: `${people.length} people punched inside ${branch.name} (checked by GPS) from ${network}, which isn't in its office Wi-Fi list. If the office's internet address changed, add it so computers on the Wi-Fi can punch again.`,
      link: "/settings?tab=branches",
    });
  } catch (err) {
    console.error("recordOfficeSighting failed", err);
  }
}

/** Suggestions per branch id, for Settings → Branches. */
export async function officeNetworkSuggestions(branches: { id: number; officeIps: string; ignoredIps: string }[]): Promise<Map<number, NetworkSuggestion[]>> {
  const rows = await prisma.officeNetworkSighting.findMany({
    where: { day: { gte: ymdToDb(addDays(istDate(), -(SUGGEST_DAYS - 1))) } },
    select: { branchId: true, network: true, employeeId: true, day: true },
  });
  const out = new Map<number, NetworkSuggestion[]>();
  for (const b of branches) {
    const mine = rows.filter((r) => r.branchId === b.id).map((r) => ({ network: r.network, employeeId: r.employeeId, day: dbToYmd(r.day) }));
    const list = suggestNetworks(mine, b.officeIps, b.ignoredIps);
    if (list.length) out.set(b.id, list);
  }
  return out;
}

/** Nightly: forget sightings older than the suggestion window. */
export async function pruneOfficeSightings(today = istDate()): Promise<number> {
  const { count } = await prisma.officeNetworkSighting.deleteMany({ where: { day: { lt: ymdToDb(addDays(today, -SUGGEST_DAYS)) } } });
  return count;
}
