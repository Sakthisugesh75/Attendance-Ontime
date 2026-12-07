/**
 * Office network (pure, no database). A branch can list the public internet addresses of its
 * office Wi-Fi / broadband. A request that comes from one of them counts as "at that office",
 * the same as a GPS check inside its radius. This is how desktops and laptops (which have no GPS)
 * get through. Phones off the Wi-Fi still use their location.
 *
 * Entries: one per line or comma separated.
 * - IPv4: an exact address (203.0.113.7) or a range from /16 to /32 (203.0.113.0/29). Behind a
 *   router every computer shares the office's one IPv4 address.
 * - IPv6: an exact address, or a prefix from /32 to /128. With IPv6 each computer has its own
 *   address that changes often; what they share is the office's /64 (2001:db8:1:2::/64).
 */

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function v4ToInt(ip: string): number | null {
  const m = IPV4.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!;
}

/** An IPv6 address as a 128-bit number, or null when it isn't one. */
function v6ToBig(ip: string): bigint | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || !ip.includes(":")) return null;
  const halves = ip.toLowerCase().split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array<string>(Math.max(missing, 0)).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.reduce((acc, g) => (acc << BigInt(16)) | BigInt(parseInt(g, 16)), BigInt(0));
}

const V6_ALL = (BigInt(1) << BigInt(128)) - BigInt(1);
const v6Mask = (bits: number) => (bits === 0 ? BigInt(0) : (V6_ALL << BigInt(128 - bits)) & V6_ALL);
const v4Mask = (bits: number) => (bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0);

/** Short IPv6 text for a 128-bit number (longest run of zero groups as "::"). */
function bigToV6(n: bigint): string {
  const groups = Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(112 - i * 16)) & BigInt(0xffff)).toString(16));
  let best = { at: -1, len: 0 };
  for (let i = 0; i < 8; ) {
    if (groups[i] !== "0") {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === "0") j++;
    if (j - i > best.len && j - i > 1) best = { at: i, len: j - i };
    i = j;
  }
  if (best.at < 0) return groups.join(":");
  return `${groups.slice(0, best.at).join(":")}::${groups.slice(best.at + best.len).join(":")}`;
}

/** "::ffff:203.0.113.7" (IPv4 seen through an IPv6 socket) → "203.0.113.7"; trims and lower-cases. */
export function normalizeIp(ip: string): string {
  const s = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  return mapped ? mapped[1]! : s;
}

export type NetworkEntry = { kind: "v4"; base: number; bits: number } | { kind: "v6"; base: bigint; bits: number };

/** One entry from the list, or null when it isn't a valid address or range. */
export function parseEntry(raw: string): NetworkEntry | null {
  const s = normalizeIp(raw);
  const [addr, bitsRaw, extra] = s.split("/");
  if (extra !== undefined || !addr) return null;
  if (bitsRaw !== undefined && !/^\d{1,3}$/.test(bitsRaw)) return null;
  const n4 = v4ToInt(addr);
  if (n4 !== null) {
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
    // Wider than /16 would let a whole internet provider in: almost certainly a mistake.
    if (bits < 16 || bits > 32) return null;
    return { kind: "v4", base: (n4 & v4Mask(bits)) >>> 0, bits };
  }
  const n6 = v6ToBig(addr);
  if (n6 === null) return null;
  const bits = bitsRaw === undefined ? 128 : Number(bitsRaw);
  if (bits < 32 || bits > 128) return null;
  return { kind: "v6", base: n6 & v6Mask(bits), bits };
}

/** Splits the stored text into entries (blank lines and spaces ignored). */
export const splitEntries = (list: string) =>
  list
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** The entries that aren't valid, for the settings form's error message. */
export const invalidEntries = (list: string) => splitEntries(list).filter((e) => !parseEntry(e));

/** Tidies the list for storage: one entry per line, duplicates dropped. */
export const tidyEntries = (list: string) => [...new Set(splitEntries(list))].join("\n");

export function ipMatches(ip: string, entry: NetworkEntry): boolean {
  const s = normalizeIp(ip);
  if (entry.kind === "v4") {
    const n = v4ToInt(s);
    return n !== null && ((n & v4Mask(entry.bits)) >>> 0) === entry.base;
  }
  const n = v6ToBig(s);
  return n !== null && (n & v6Mask(entry.bits)) === entry.base;
}

/** Is `ip` one of the addresses in the list? */
export function ipInList(ip: string | null | undefined, list: string | null | undefined): boolean {
  if (!ip || !list) return false;
  return splitEntries(list).some((raw) => {
    const e = parseEntry(raw);
    return !!e && ipMatches(ip, e);
  });
}

/** The first office whose network the request comes from, or null. */
export function officeOnNetwork<T extends { officeIps?: string | null }>(ip: string | null | undefined, offices: T[]): T | null {
  return offices.find((o) => ipInList(ip, o.officeIps)) ?? null;
}

/**
 * Addresses that never identify an office from the outside: this computer (::1, 127.x), the
 * private ranges inside a network (10.x, 192.168.x, …) and link-local ones. Seen when the app
 * runs on the same machine or network, e.g. on localhost.
 */
export function isLocalAddress(ip: string | null | undefined): boolean {
  if (!ip) return true;
  const s = normalizeIp(ip);
  const n4 = v4ToInt(s);
  if (n4 !== null) {
    const inRange = (base: string, bits: number) => ((n4 & v4Mask(bits)) >>> 0) === v4ToInt(base);
    return [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]].some(([b, bits]) => inRange(b as string, bits as number));
  }
  const n6 = v6ToBig(s);
  if (n6 === null) return true;
  if (n6 <= BigInt(1)) return true; // :: and ::1
  const top = n6 >> BigInt(112);
  return (top & BigInt(0xfe00)) === BigInt(0xfc00) || (top & BigInt(0xffc0)) === BigInt(0xfe80); // fc00::/7 private, fe80::/10 link-local
}

/**
 * What to save for the office, given one computer's public address: IPv4 as it is (the whole
 * office shares it), IPv6 as its /64 (each computer has its own address inside the office's /64).
 * Null for local addresses and anything that isn't an address.
 */
export function networkFor(ip: string | null | undefined): string | null {
  if (!ip || isLocalAddress(ip)) return null;
  const s = normalizeIp(ip);
  if (v4ToInt(s) !== null) return s;
  const n6 = v6ToBig(s);
  return n6 === null ? null : `${bigToV6(n6 & v6Mask(64))}/64`;
}

// ---- Suggestions from GPS-checked punches ------------------------------------------------------

/** How many different people must be seen on a network at the office before it's suggested. */
export const SUGGEST_MIN_PEOPLE = 2;
/** Only recent sightings count (older rows are cleared nightly). */
export const SUGGEST_DAYS = 7;

export interface NetworkSuggestion {
  network: string;
  people: number;
  /** YYYY-MM-DD */
  lastSeen: string;
}

/** True when the network (an IPv4 address or an IPv6 /64) is already covered by the list. */
export function networkListed(network: string, list: string | null | undefined): boolean {
  return ipInList(network.split("/")[0], list) || splitEntries(list ?? "").includes(network);
}

/**
 * The networks to offer HR for one branch: seen on GPS-checked punches inside the office by at
 * least SUGGEST_MIN_PEOPLE different people, and not already listed or ignored. One person alone
 * isn't enough: a phone on mobile data has its own address, which isn't the office's.
 */
export function suggestNetworks(
  sightings: { network: string; employeeId: number; day: string }[],
  officeIps: string,
  ignoredIps: string,
  minPeople = SUGGEST_MIN_PEOPLE,
): NetworkSuggestion[] {
  const by = new Map<string, { people: Set<number>; lastSeen: string }>();
  for (const s of sightings) {
    const e = by.get(s.network) ?? { people: new Set<number>(), lastSeen: s.day };
    e.people.add(s.employeeId);
    if (s.day > e.lastSeen) e.lastSeen = s.day;
    by.set(s.network, e);
  }
  return [...by.entries()]
    .filter(([net, e]) => e.people.size >= minPeople && !networkListed(net, officeIps) && !splitEntries(ignoredIps).includes(net))
    .map(([network, e]) => ({ network, people: e.people.size, lastSeen: e.lastSeen }))
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen) || b.people - a.people);
}
