"use client";

import { CircleAlert, CircleCheck, Copy, Download, KeyRound, Loader2, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { confirmTwoStepSetup, makeNewRecoveryCodes, startTwoStepSetup, turnOffTwoStep } from "@/lib/actions/two-step";

type View = { kind: "idle" } | { kind: "setup"; key: string; uri: string } | { kind: "codes"; codes: string[] } | { kind: "off" } | { kind: "newCodes" };

/** Setup (key + link → first code → recovery codes), new recovery codes, and turning it off. */
export function TwoStepPanel({ on, since, recoveryLeft }: { on: boolean; since: string | null; recoveryLeft: number }) {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: "idle" });
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");

  const go = (next: View) => {
    setError("");
    setCode("");
    setPassword("");
    setView(next);
  };
  const run = (work: () => Promise<void>) =>
    start(async () => {
      setError("");
      await work();
    });

  if (view.kind === "codes") return <RecoveryCodes codes={view.codes} onDone={() => (go({ kind: "idle" }), router.refresh())} />;

  if (view.kind === "setup") {
    return (
      <Panel bodyClassName="px-5 py-5 sm:px-6" title="Set up two-step sign-in" description="Takes about a minute. You'll need your phone.">
        <ol className="space-y-6">
          <Step n={1} title="Get an authenticator app">
            Install Google Authenticator, Microsoft Authenticator or any app that makes 6-digit sign-in codes, from your phone&apos;s app store.
          </Step>
          <Step n={2} title="Add your account to it">
            <p>On this phone, tap the button. On a computer, choose &ldquo;Enter a setup key&rdquo; in the app and type this key (time-based):</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <code className="rounded-full bg-glass px-4 py-2 text-body font-semibold tracking-wider text-ink tabular-nums [font-feature-settings:'zero']">{view.key}</code>
              <Button variant="outline" size="sm" type="button" onClick={() => copy(view.key.replace(/\s/g, ""), "Setup key copied")}>
                <Copy aria-hidden />
                Copy key
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a href={view.uri}>
                  <Smartphone aria-hidden />
                  Open in authenticator app
                </a>
              </Button>
            </div>
          </Step>
          <Step n={3} title="Type the code it shows">
            <form
              className="mt-3 flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  const res = await confirmTwoStepSetup({ code });
                  if (!res.ok) return setError(res.error);
                  toast.success(res.message);
                  go({ kind: "codes", codes: res.codes });
                });
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="setup-code">6-digit code</Label>
                <Input
                  id="setup-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  className="w-40 tabular-nums tracking-widest"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </div>
              <Button type="submit" disabled={pending} aria-busy={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <ShieldCheck aria-hidden />}
                Turn on
              </Button>
              <Button type="button" variant="ghost" onClick={() => go({ kind: "idle" })}>
                Cancel
              </Button>
            </form>
          </Step>
        </ol>
        <ErrorLine error={error} />
      </Panel>
    );
  }

  if (!on) {
    return (
      <Panel bodyClassName="px-5 py-5 sm:px-6" title="Two-step sign-in" description="After your password, also type a code from an app on your phone. Someone who learns your password still can't get in.">
        <div className="space-y-4">
          <p className="flex items-center gap-2 text-body text-ink-2">
            <ShieldOff aria-hidden className="size-4 text-ink-3" />
            Off: your password alone signs you in.
          </p>
          <p className="text-body text-ink-2">It&apos;s your choice. Once it&apos;s on, the website and the phone app both ask for the code when you sign in.</p>
          <Button
            type="button"
            disabled={pending}
            aria-busy={pending}
            onClick={() =>
              run(async () => {
                const res = await startTwoStepSetup();
                if (!res.ok) return setError(res.error);
                go({ kind: "setup", key: res.key, uri: res.uri });
              })
            }
          >
            {pending ? <Loader2 className="animate-spin" /> : <ShieldCheck aria-hidden />}
            Set up two-step sign-in
          </Button>
          <ErrorLine error={error} />
        </div>
      </Panel>
    );
  }

  return (
    <Panel bodyClassName="px-5 py-5 sm:px-6" title="Two-step sign-in" description="After your password, you also type a code from the authenticator app on your phone.">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-st-present-tint px-3 text-caption font-semibold text-st-present-fg">
            <CircleCheck aria-hidden className="size-3.5" />
            On
          </span>
          {since && <span className="text-body text-ink-2 tabular-nums">Since {since}</span>}
        </div>
        <p className={recoveryLeft <= 2 ? "flex items-start gap-2 text-body text-danger" : "text-body text-ink-2"}>
          {recoveryLeft <= 2 && <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
          <span className="tabular-nums">
            {recoveryLeft === 0
              ? "You have no recovery codes left. Make new ones so you can still get in if you lose your phone."
              : `${recoveryLeft} recovery ${recoveryLeft === 1 ? "code" : "codes"} left. Each one signs you in once if you lose your phone.`}
          </span>
        </p>

        {view.kind === "idle" && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => go({ kind: "newCodes" })}>
              <KeyRound aria-hidden />
              Make new recovery codes
            </Button>
            <Button type="button" variant="ghost" onClick={() => go({ kind: "off" })}>
              <ShieldOff aria-hidden />
              Turn off
            </Button>
          </div>
        )}

        {view.kind === "newCodes" && (
          <form
            className="space-y-4 rounded-lg bg-glass p-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const res = await makeNewRecoveryCodes({ code });
                if (!res.ok) return setError(res.error);
                toast.success(res.message);
                go({ kind: "codes", codes: res.codes });
              });
            }}
          >
            <p className="text-body text-ink-2">Your old recovery codes will stop working.</p>
            <CodeField value={code} onChange={setCode} />
            <ErrorLine error={error} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending} aria-busy={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <KeyRound aria-hidden />}
                Make new codes
              </Button>
              <Button type="button" variant="ghost" onClick={() => go({ kind: "idle" })}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {view.kind === "off" && (
          <form
            className="space-y-4 rounded-lg bg-glass p-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const res = await turnOffTwoStep({ password, code });
                if (!res.ok) return setError(res.error);
                toast.success(res.message);
                go({ kind: "idle" });
                router.refresh();
              });
            }}
          >
            <p className="text-body text-ink-2">After this, your password alone signs you in. Remove the account from the authenticator app afterwards.</p>
            <div className="space-y-1.5">
              <Label htmlFor="off-password">Your password</Label>
              <Input id="off-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <CodeField value={code} onChange={setCode} />
            <ErrorLine error={error} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="destructive" disabled={pending} aria-busy={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <ShieldOff aria-hidden />}
                Turn off two-step sign-in
              </Button>
              <Button type="button" variant="ghost" onClick={() => go({ kind: "idle" })}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-label font-semibold text-on-brand tabular-nums">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-title-3 text-ink">{title}</h3>
        <div className="text-body text-ink-2">{children}</div>
      </div>
    </li>
  );
}

function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="two-step-code">Code from your authenticator app</Label>
      <Input id="two-step-code" autoComplete="one-time-code" maxLength={20} required className="max-w-xs tabular-nums" aria-describedby="two-step-code-hint" value={value} onChange={(e) => onChange(e.target.value)} />
      <p id="two-step-code-hint" className="text-caption text-ink-3">
        Lost your phone? A recovery code works here too.
      </p>
    </div>
  );
}

function ErrorLine({ error }: { error: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="mt-4 flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {error}
    </p>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = `Attendance Desk recovery codes\nEach code signs you in once if you can't use your authenticator app.\n\n${codes.join("\n")}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "attendance-desk-recovery-codes.txt" });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Panel bodyClassName="px-5 py-5 sm:px-6" title="Save your recovery codes" description="If you lose your phone, each code signs you in once. This is the only time they're shown.">
      <div className="space-y-5">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Recovery codes">
          {codes.map((c) => (
            <li key={c} className="rounded-full bg-glass px-3 py-2 text-center text-body font-semibold text-ink tabular-nums [font-feature-settings:'zero']">
              {c}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => copy(codes.join("\n"), "Recovery codes copied")}>
            <Copy aria-hidden />
            Copy codes
          </Button>
          <Button type="button" variant="outline" onClick={download}>
            <Download aria-hidden />
            Download
          </Button>
          <Button type="button" onClick={onDone}>
            <CircleCheck aria-hidden />
            I&apos;ve saved them
          </Button>
        </div>
        <p className="text-caption text-ink-3">Keep them somewhere safe, like a password manager or a printed page, and not on the same phone as the app.</p>
      </div>
    </Panel>
  );
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("Couldn't copy. Select the text and copy it instead.");
  }
}
