import { describe, expect, it } from "vitest";
import { placeAt, type BranchOffice } from "@/lib/branch-rules";
import { invalidEntries, ipInList, isLocalAddress, networkFor, normalizeIp, officeOnNetwork, parseEntry, suggestNetworks, tidyEntries } from "@/lib/office-network";

describe("office network", () => {
  it("matches an exact IPv4 address", () => {
    expect(ipInList("203.0.113.7", "203.0.113.7")).toBe(true);
    expect(ipInList("203.0.113.8", "203.0.113.7")).toBe(false);
  });

  it("matches an IPv4 range", () => {
    expect(ipInList("203.0.113.5", "203.0.113.0/29")).toBe(true);
    expect(ipInList("203.0.113.8", "203.0.113.0/29")).toBe(false);
  });

  it("treats IPv4 seen through IPv6 as IPv4", () => {
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipInList("::ffff:203.0.113.7", "203.0.113.7")).toBe(true);
  });

  it("matches IPv6 in short or long form", () => {
    expect(ipInList("2001:db8::1", "2001:0db8:0000:0000:0000:0000:0000:0001")).toBe(true);
    expect(ipInList("2001:db8::2", "2001:db8::1")).toBe(false);
  });

  it("reads lists split by lines, commas or spaces", () => {
    const list = "198.51.100.4,\n 203.0.113.7  2001:db8::1";
    expect(ipInList("203.0.113.7", list)).toBe(true);
    expect(ipInList("2001:db8::1", list)).toBe(true);
    expect(tidyEntries("1.2.3.4, 1.2.3.4\n5.6.7.8")).toBe("1.2.3.4\n5.6.7.8");
  });

  it("rejects nonsense and ranges wide enough to let a whole provider in", () => {
    expect(parseEntry("300.1.1.1")).toBeNull();
    expect(parseEntry("10.0.0.0/8")).toBeNull();
    expect(parseEntry("office wifi")).toBeNull();
    expect(invalidEntries("203.0.113.7, hello, 1.2.3.0/24")).toEqual(["hello"]);
  });

  it("never matches without an address or a list", () => {
    expect(ipInList(null, "203.0.113.7")).toBe(false);
    expect(ipInList("203.0.113.7", "")).toBe(false);
  });

  it("finds the office whose network the request comes from", () => {
    const offices = [
      { id: 1, officeIps: "198.51.100.4" },
      { id: 2, officeIps: "203.0.113.0/30" },
    ];
    expect(officeOnNetwork("203.0.113.2", offices)?.id).toBe(2);
    expect(officeOnNetwork("192.0.2.1", offices)).toBeNull();
  });
});

describe("placeAt (office Wi-Fi first, then GPS)", () => {
  const pinned: BranchOffice = { id: 1, name: "Chennai", lat: 13.0827, lng: 80.2707, radiusMeters: 200, officeIps: "203.0.113.7" };
  const wifiOnly: BranchOffice = { id: 2, name: "Coimbatore", lat: null, lng: null, radiusMeters: 200, officeIps: "198.51.100.0/30" };
  const atDesk = { lat: 13.0827, lng: 80.2707, accuracy: 20 };
  const farAway = { lat: 13.2, lng: 80.3, accuracy: 20 };

  it("the office Wi-Fi is enough, with no location", () => {
    expect(placeAt("203.0.113.7", null, [pinned])).toMatchObject({ ok: true, via: "network", branch: { id: 1 } });
  });

  it("off the Wi-Fi, GPS inside the radius still works", () => {
    expect(placeAt("192.0.2.9", atDesk, [pinned])).toMatchObject({ ok: true, via: "gps" });
    expect(placeAt("192.0.2.9", farAway, [pinned])).toMatchObject({ ok: false, reason: "far" });
    expect(placeAt("192.0.2.9", null, [pinned])).toEqual({ ok: false, reason: "no-location" });
  });

  it("a Wi-Fi-only branch can't be reached by GPS", () => {
    expect(placeAt("192.0.2.9", atDesk, [wifiOnly])).toEqual({ ok: false, reason: "network-only" });
    expect(placeAt("198.51.100.2", null, [wifiOnly])).toMatchObject({ ok: true, via: "network", branch: { id: 2 } });
  });

  it("nothing set up means nothing to check", () => {
    expect(placeAt(null, null, [{ ...pinned, lat: null, lng: null, officeIps: "" }])).toMatchObject({ ok: true, via: "none" });
  });
});

describe("IPv6 office prefixes and local addresses", () => {
  it("matches every computer inside the office's IPv6 /64", () => {
    const list = "2001:db8:1ce1:e852::/64";
    expect(ipInList("2001:db8:1ce1:e852:ad75:6135:2509:5271", list)).toBe(true);
    expect(ipInList("2001:db8:1ce1:e852:1:2:3:4", list)).toBe(true);
    expect(ipInList("2001:db8:1ce1:e853::1", list)).toBe(false);
  });

  it("rejects IPv6 prefixes wider than /32", () => {
    expect(parseEntry("2001:db8::/16")).toBeNull();
    expect(parseEntry("2001:db8::/48")).not.toBeNull();
  });

  it("saves IPv4 as is and IPv6 as its /64", () => {
    expect(networkFor("110.226.0.9")).toBe("110.226.0.9");
    expect(networkFor("2001:db8:1ce1:e852:ad75:6135:2509:5271")).toBe("2001:db8:1ce1:e852::/64");
    expect(networkFor("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("never offers this computer or a private network as the office", () => {
    for (const ip of ["::1", "127.0.0.1", "192.168.1.25", "10.0.0.4", "172.20.1.1", "fe80::1", "fd00::5", "100.64.3.2"]) {
      expect(isLocalAddress(ip)).toBe(true);
      expect(networkFor(ip)).toBeNull();
    }
    expect(isLocalAddress("203.0.113.7")).toBe(false);
    expect(isLocalAddress("2001:db8::1")).toBe(false);
  });
});

describe("suggestNetworks", () => {
  const seen = (network: string, employeeId: number, day = "2026-12-04") => ({ network, employeeId, day });

  it("suggests a network once two different people punched inside the office from it", () => {
    expect(suggestNetworks([seen("2001:db8:1:2::/64", 1)], "", "")).toEqual([]);
    expect(suggestNetworks([seen("2001:db8:1:2::/64", 1), seen("2001:db8:1:2::/64", 1, "2026-12-03")], "", "")).toEqual([]);
    expect(suggestNetworks([seen("2001:db8:1:2::/64", 1), seen("2001:db8:1:2::/64", 2, "2026-12-03")], "", "")).toEqual([
      { network: "2001:db8:1:2::/64", people: 2, lastSeen: "2026-12-04" },
    ]);
  });

  it("leaves out networks already listed or ignored", () => {
    const two = (n: string) => [seen(n, 1), seen(n, 2)];
    expect(suggestNetworks(two("203.0.113.7"), "203.0.113.0/29", "")).toEqual([]);
    expect(suggestNetworks(two("2001:db8:1:2::/64"), "2001:db8:1:2::/64", "")).toEqual([]);
    expect(suggestNetworks(two("2001:db8:1:2::/64"), "2001:db8:1::/48", "")).toEqual([]);
    expect(suggestNetworks(two("203.0.113.7"), "", "203.0.113.7")).toEqual([]);
  });
});
