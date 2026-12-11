"use client";

import { CircleAlert, Loader2, LocateFixed, MapPin } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Illustration } from "@/components/ui/illustration";
import { reportOfficeLocation } from "@/lib/actions/office";

/** Re-check this often while the app is open (an office check lasts 15 minutes). */
const RECHECK_MS = 5 * 60_000;

type Status = { kind: "idle" } | { kind: "checking" } | { kind: "message"; text: string; tone: "info" | "danger" };

function locate(): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("This device can't share its location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? "Location is blocked for this app. Allow it in your browser or phone settings, then check again."
              : "Couldn't get your location. Try again near a window or with GPS on.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

/**
 * Office-only roles (DESIGN.md glass card + office art): checks the location in the background
 * while the app is open, and when the person is outside their office shows what's closed and why.
 * Rendered by the dashboard layout only for people whose access depends on where they are.
 */
export function OfficeGate({ outside, roleName }: { outside: boolean; roleName: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const busy = useRef(false);

  const check = useCallback(
    async (manual: boolean) => {
      if (busy.current || (!manual && document.visibilityState !== "visible")) return;
      busy.current = true;
      if (manual || outside) setStatus({ kind: "checking" });
      try {
        const res = await reportOfficeLocation(await locate());
        if (!res.ok) setStatus({ kind: "message", text: res.error, tone: "danger" });
        else if ("free" in res) {
          setStatus({ kind: "idle" });
          if (outside) router.refresh();
        } else if (res.atOffice) {
          setStatus({ kind: "idle" });
          if (res.changed || outside) router.refresh();
        } else {
          setStatus({ kind: "message", text: res.message, tone: res.reason === "rough" || res.reason === "mocked" ? "danger" : "info" });
          if (res.changed) router.refresh();
        }
      } catch (e) {
        setStatus({ kind: "message", text: `${e instanceof Error ? e.message : "Couldn't get your location."} On a computer, connect to the office Wi-Fi instead.`, tone: "danger" });
        // No GPS (a desktop): the server also recognises the office Wi-Fi, so look again.
        if (manual) router.refresh();
      } finally {
        busy.current = false;
      }
    },
    [outside, router],
  );

  useEffect(() => {
    check(false);
    const id = setInterval(() => check(false), RECHECK_MS);
    const onVisible = () => document.visibilityState === "visible" && check(false);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  if (!outside) return null;

  return (
    <section aria-labelledby="office-gate-title" className="mb-6 flex flex-col gap-4 rounded-xl bg-surface p-5 shadow-card sm:flex-row sm:items-center sm:p-6" data-testid="office-gate">
      <Illustration name="office" size={64} className="max-sm:size-14" />
      <div className="min-w-0 flex-1">
        <h2 id="office-gate-title" className="text-title-3 text-ink">
          You&apos;re outside the office
        </h2>
        <p className="mt-1 text-body text-ink-2">
          Your {roleName} access opens when you&apos;re at your office or on its Wi-Fi. Until then you can still see your attendance, ask for leave or WFH, fix a punch and write
          your report.
        </p>
        <p className="mt-2 flex items-center gap-1.5 text-caption text-ink-3 tabular-nums" aria-live="polite">
          {status.kind === "checking" ? (
            <>
              <Loader2 aria-hidden className="size-3.5 animate-spin" /> Checking where you are…
            </>
          ) : status.kind === "message" ? (
            <span className={status.tone === "danger" ? "flex items-center gap-1.5 text-danger" : "flex items-center gap-1.5"}>
              {status.tone === "danger" ? <CircleAlert aria-hidden className="size-3.5 shrink-0" /> : <MapPin aria-hidden className="size-3.5 shrink-0" />}
              {status.text}
            </span>
          ) : (
            <>
              <MapPin aria-hidden className="size-3.5" /> We check again every few minutes while the app is open.
            </>
          )}
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:w-44 sm:shrink-0">
        <Button type="button" onClick={() => check(true)} disabled={status.kind === "checking"} aria-busy={status.kind === "checking"} className="max-md:h-11">
          {status.kind === "checking" ? <Loader2 className="animate-spin" /> : <LocateFixed />} Check again
        </Button>
        <Button asChild variant="outline" className="max-md:h-11">
          <Link href="/requests?new=WFH">Ask for WFH</Link>
        </Button>
      </div>
    </section>
  );
}
