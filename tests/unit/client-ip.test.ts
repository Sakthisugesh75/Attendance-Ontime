import { afterEach, describe, expect, it } from "vitest";
import { clientIp } from "@/lib/client-ip";

const h = (xff?: string, realIp?: string) => new Headers({ ...(xff && { "x-forwarded-for": xff }), ...(realIp && { "x-real-ip": realIp }) });

afterEach(() => {
  delete process.env.TRUSTED_PROXY_HOPS;
});

describe("clientIp", () => {
  it("takes the address our proxy added, not what the visitor sent", () => {
    expect(clientIp(h("1.1.1.1, 2.2.2.2, 203.0.113.7"))).toBe("203.0.113.7");
    expect(clientIp(h("203.0.113.7"))).toBe("203.0.113.7");
  });

  it("a forged header can't pick the address", () => {
    expect(clientIp(h("9.9.9.9, 203.0.113.7"))).toBe(clientIp(h("8.8.8.8, 203.0.113.7")));
  });

  it("counts extra hops when set (e.g. Cloudflare in front)", () => {
    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(clientIp(h("6.6.6.6, 198.51.100.4, 172.68.0.1"))).toBe("198.51.100.4");
  });

  it("ignores the headers when no proxy is trusted", () => {
    process.env.TRUSTED_PROXY_HOPS = "0";
    expect(clientIp(h("1.1.1.1"))).toBeNull();
  });

  it("falls back to x-real-ip, then null", () => {
    expect(clientIp(h(undefined, "198.51.100.9"))).toBe("198.51.100.9");
    expect(clientIp(h())).toBeNull();
  });
});
