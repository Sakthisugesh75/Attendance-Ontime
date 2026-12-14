import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStaleCodeError, reloadOnceForStaleCode } from "@/lib/stale-code";

const factoryError = new Error(
  "Module [project]/lib/actions/data:a716b5 [app-client] (ecmascript) <text/javascript> was instantiated because it was required from module [project]/components/settings/company-section.tsx [app-client] (ecmascript), but the module factory is not available.",
);

describe("stale code errors", () => {
  it("recognises the Turbopack and chunk-loading failures", () => {
    expect(isStaleCodeError(factoryError)).toBe(true);
    expect(isStaleCodeError(Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" }))).toBe(true);
    expect(isStaleCodeError(new TypeError("Failed to fetch dynamically imported module: /x.js"))).toBe(true);
  });

  it("leaves ordinary errors alone", () => {
    expect(isStaleCodeError(new Error("Cannot read properties of undefined (reading 'name')"))).toBe(false);
    expect(isStaleCodeError(new Error("Could not save the review. Try again."))).toBe(false);
  });
});

describe("reloading once", () => {
  const store = new Map<string, string>();
  const reload = vi.fn();

  beforeEach(() => {
    store.clear();
    reload.mockClear();
    vi.stubGlobal("window", { location: { reload } });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reloads for a stale-code error, but not twice in a row (no reload loop)", () => {
    expect(reloadOnceForStaleCode(factoryError)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnceForStaleCode(factoryError)).toBe(false); // still broken after the reload: show the error screen
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads again once the window has passed", () => {
    store.set("stale-code-reload-at", String(Date.now() - 60_000));
    expect(reloadOnceForStaleCode(factoryError)).toBe(true);
  });

  it("never reloads for other errors", () => {
    expect(reloadOnceForStaleCode(new Error("boom"))).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
