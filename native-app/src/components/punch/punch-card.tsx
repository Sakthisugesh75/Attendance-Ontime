import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import {
  CircleCheck,
  House,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  PartyPopper,
  Wifi,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Card, Tile } from "@/components/ui/card";
import { Chip, GlassChip } from "@/components/ui/chip";
import { Banner } from "@/components/ui/misc";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { confirmIdentity } from "@/lib/biometrics";
import { clock, duration, istMinutesNow, timeOf } from "@/lib/format";
import { statusMeta } from "@/lib/status";
import { useTheme } from "@/lib/theme";
import type { Today } from "@/lib/types";
import { DayStrip } from "./day-strip";
import { currentFix, type Fix } from "./location";
import { SelfieCamera } from "./selfie-camera";
import { SlideToPunch } from "./slide-to-punch";

function useNow(every = 15_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

/**
 * Today (DESIGN.md v4, same rules as the website's punch card): status chip and live time, one
 * headline number, the day strip, only the facts that exist so far, and slide-to-punch.
 * A punch: slide → fingerprint (if the phone has one) → location (when the company checks it and
 * you're not on the office Wi-Fi) → selfie (if asked) → the server decides.
 */
export function PunchCard({ data }: { data: Today }) {
  const t = useTheme();
  const queryClient = useQueryClient();
  const now = useNow();
  const { today, punch } = data;
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [selfieOpen, setSelfieOpen] = useState(false);
  // A new camera each time it opens, so "ready" and errors from the last punch don't carry over.
  const [selfieRound, setSelfieRound] = useState(0);
  const [pendingFix, setPendingFix] = useState<Fix | null>(null);

  const punchedIn = !!today.punchInAt;
  const punchedOut = !!today.punchOutAt;
  const kind: "IN" | "OUT" | "DONE" = !punchedIn
    ? "IN"
    : !punchedOut
      ? "OUT"
      : "DONE";
  const offDay = today.holiday ?? (today.weeklyOff ? "Weekly off" : null);
  const nowMin = istMinutesNow(now);
  const inMin = today.punchInAt
    ? istMinutesNow(new Date(today.punchInAt))
    : null;
  const outMin = today.punchOutAt
    ? istMinutesNow(new Date(today.punchOutAt))
    : null;
  const worked = punchedIn
    ? Math.max(
        0,
        Math.floor(
          ((punchedOut ? new Date(today.punchOutAt!) : now).getTime() -
            new Date(today.punchInAt!).getTime()) /
            60000,
        ),
      )
    : 0;
  const target =
    inMin !== null && today.expectedOut !== null
      ? Math.max(60, today.expectedOut - inMin)
      : 480;
  const progress = punchedIn ? Math.min(1, worked / target) : 0;
  const lateMark =
    today.shiftStart !== null ? today.shiftStart + today.graceMinutes : null;
  const late = today.lateMinutes > 0;
  const offDayIn = kind === "IN" && !!offDay;
  const hm = (m: number) =>
    `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  const needsLocation = punch.locationCheck && !punch.onOfficeNetwork;

  // The headline: the one number that matters now, and a line that explains it.
  let big: string;
  let unit: string;
  let sub: string;
  let bigLate = false;
  if (offDayIn) {
    big = clock(nowMin).slice(0, 5);
    unit = clock(nowMin).slice(6);
    sub = `Today is ${offDay}. Punching in counts as overtime.`;
  } else if (kind === "IN" && lateMark !== null) {
    const left = Math.round(lateMark - nowMin);
    if (left > 0) {
      big = duration(left);
      unit = "to the late mark";
      sub = `Punch in by ${clock(lateMark)} to be on time.`;
    } else {
      big = duration(-left);
      unit = "past the late mark";
      bigLate = true;
      sub = `The late mark was ${clock(lateMark)}. Punch in now.`;
    }
  } else if (kind === "IN") {
    big = clock(nowMin).slice(0, 5);
    unit = clock(nowMin).slice(6);
    sub = "No shift is set for today.";
  } else if (kind === "OUT") {
    big = hm(worked);
    unit = "worked";
    const left = target - worked;
    sub =
      left > 0
        ? `${duration(left)} to go, out at ${today.expectedOut !== null ? clock(today.expectedOut) : "—"}`
        : `Day complete${worked - target > 0 ? `, ${duration(worked - target)} extra` : ""}. Punch out when you leave.`;
  } else {
    big = hm(worked);
    unit = "worked today";
    sub = "You're done for today. See you tomorrow!";
  }

  const facts: { k: string; v: string; note?: string }[] =
    kind === "IN"
      ? [
          today.shiftStart !== null
            ? { k: "Shift starts", v: clock(today.shiftStart) }
            : null,
          lateMark !== null ? { k: "Late after", v: clock(lateMark) } : null,
          today.shiftEnd !== null
            ? { k: "Shift ends", v: clock(today.shiftEnd) }
            : null,
        ].filter((f): f is { k: string; v: string } => !!f)
      : kind === "OUT"
        ? [
            {
              k: "Punched in",
              v: timeOf(today.punchInAt),
              note: late ? `${duration(today.lateMinutes)} late` : "On time",
            },
            {
              k: "Expected out",
              v: today.expectedOut !== null ? clock(today.expectedOut) : "—",
            },
          ]
        : [
            {
              k: "In",
              v: timeOf(today.punchInAt),
              note: late ? `${duration(today.lateMinutes)} late` : "On time",
            },
            { k: "Out", v: timeOf(today.punchOutAt) },
            { k: "Worked", v: duration(worked) },
          ];

  const art = offDayIn
    ? today.holiday
      ? "party"
      : "moon"
    : kind === "IN"
      ? lateMark !== null && nowMin > lateMark
        ? "snail"
        : "alarm"
      : kind === "OUT"
        ? "stopwatch"
        : "thumbs";
  const label = kind === "IN" ? "Punch in" : "Punch out";
  const status = today.status ? statusMeta(today.status) : null;

  const send = async (
    fix: {
      lat: number;
      lng: number;
      accuracy: number;
      mocked?: boolean;
    } | null,
    selfie: string | null,
  ) => {
    setStep(kind === "IN" ? "Punching in…" : "Punching out…");
    try {
      const r = await api<{ ok: true; message: string }>("/punch", {
        body: {
          kind: kind === "IN" ? "in" : "out",
          location: fix
            ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy }
            : null,
          mocked: fix?.mocked ?? false,
          selfie,
        },
      });
      // Recorded by the server: a vibration hiccup must never turn this into "could not record".
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      setConfirmed(
        `${r.message}, recorded at ${timeOf(new Date().toISOString())} IST by the server`,
      );
      await queryClient.invalidateQueries({ queryKey: ["today"] });
      queryClient.invalidateQueries({ queryKey: ["attendance"] });
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Could not record the punch. Try again.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
    } finally {
      setBusy(false);
      setStep("");
    }
  };

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConfirmed(null);
    try {
      await prepare();
    } catch {
      // A fingerprint or location failure must never leave the slider stuck on "Working…".
      setBusy(false);
      setStep("");
      setError("Couldn't get ready to punch. Try again.");
    }
  };

  /** Fingerprint, then location, then the selfie (or straight to sending). */
  const prepare = async () => {
    const me = await confirmIdentity(
      kind === "IN"
        ? "Confirm it's you to punch in"
        : "Confirm it's you to punch out",
    );
    if (!me.ok) {
      setBusy(false);
      if (me.message) setError(me.message);
      return;
    }
    let fix: Awaited<ReturnType<typeof currentFix>> | null = null;
    if (needsLocation) {
      setStep("Checking your location…");
      fix = await currentFix();
      // No location isn't the end: an approved WFH lets the server accept it. Otherwise explain.
      if (!fix.ok && !punch.remoteToday) {
        setBusy(false);
        setStep("");
        setError(`${fix.message} Or connect to the office Wi-Fi.`);
        return;
      }
    }
    const location = fix?.ok ? fix.fix : null;
    if (punch.selfieRequired) {
      setPendingFix(location);
      setSelfieRound((n) => n + 1);
      setSelfieOpen(true);
      setStep("Take a selfie…");
      return;
    }
    await send(location, null);
  };

  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
          {status ? (
            <Chip label={status.label} icon={status.icon} tone={status.tone} />
          ) : (
            <Chip
              label={offDay ?? "Not punched in"}
              icon={offDay ? (today.holiday ? PartyPopper : Moon) : undefined}
              tone={offDay ? (today.holiday ? "holiday" : "weeklyoff") : null}
            />
          )}
        </View>
        <Text variant="meta" tone="ink3" importantForAccessibility="no">
          {clock(nowMin)}
        </Text>
      </View>

      <View accessible accessibilityLabel={`${big} ${unit}. ${sub}`}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "baseline",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <Text
            variant="hero"
            style={bigLate ? { color: t.st.late.fg } : undefined}
          >
            {big}
          </Text>
          <Text variant="strong" tone="ink2">
            {unit}
          </Text>
        </View>
        <Text variant="meta" tone="ink2">
          {sub}
        </Text>
      </View>

      <DayStrip
        shiftStart={today.shiftStart}
        shiftEnd={today.shiftEnd}
        lateMark={lateMark}
        inMin={inMin}
        outMin={outMin}
        nowMin={nowMin}
        late={late}
        progress={progress}
        art={art}
      />

      {facts.length > 0 && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {facts.map((f) => (
            <Tile
              key={f.k}
              style={{ flex: 1, paddingVertical: 10, paddingHorizontal: 12 }}
            >
              <Text variant="caption" tone="ink3">
                {f.k}
              </Text>
              <Text variant="strong">{f.v}</Text>
              {f.note ? (
                <Text
                  variant="caption"
                  style={{
                    color:
                      f.note === "On time" ? t.st.present.fg : t.st.late.fg,
                  }}
                >
                  {f.note}
                </Text>
              ) : null}
            </Tile>
          ))}
        </View>
      )}

      {(punch.onOfficeNetwork ||
        punch.remoteToday ||
        (needsLocation && kind !== "DONE")) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {punch.onOfficeNetwork && (
            <GlassChip icon={Wifi} label="On office Wi-Fi" />
          )}
          {punch.remoteToday && (
            <GlassChip
              icon={House}
              label={
                punch.remoteToday === "WFH"
                  ? "WFH approved today"
                  : "On duty today"
              }
            />
          )}
          {needsLocation && !punch.remoteToday && kind !== "DONE" && (
            <GlassChip icon={MapPin} label="Location checked when you punch" />
          )}
        </View>
      )}

      {kind === "DONE" ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            minHeight: 56,
            borderRadius: 999,
            backgroundColor: t.sunken,
          }}
        >
          <CircleCheck size={20} color={t.ink2} />
          <Text variant="strong" tone="ink2">
            Done for today
          </Text>
        </View>
      ) : (
        <SlideToPunch
          label={label}
          icon={
            offDayIn
              ? today.holiday
                ? PartyPopper
                : Moon
              : kind === "IN"
                ? LogIn
                : LogOut
          }
          busy={busy}
          onComplete={start}
        />
      )}

      {step ? (
        <Text variant="caption" tone="ink3" style={{ textAlign: "center" }}>
          {step}
        </Text>
      ) : null}
      {error && <Banner>{error}</Banner>}
      {confirmed && !error ? (
        <View
          accessibilityLiveRegion="polite"
          style={{ flexDirection: "row", gap: 8, alignItems: "center" }}
        >
          <CircleCheck size={16} color={t.st.present.fg} />
          <Text variant="caption" style={{ color: t.st.present.fg, flex: 1 }}>
            {confirmed}
          </Text>
        </View>
      ) : null}

      <SelfieCamera
        key={selfieRound}
        open={selfieOpen}
        onCancel={() => {
          setSelfieOpen(false);
          setBusy(false);
          setStep("");
        }}
        onTaken={(dataUrl) => {
          setSelfieOpen(false);
          send(pendingFix, dataUrl);
        }}
      />
    </Card>
  );
}
