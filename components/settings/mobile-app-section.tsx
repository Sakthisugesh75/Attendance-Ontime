"use client";

import { CircleAlert, Copy, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fileSize } from "@/lib/file-size";
import type { AndroidApp } from "@/lib/mobile-app";
import { formatDate, formatTime, istDate } from "@/lib/time";
import { SettingsCard, SettingsSection } from "./section";

/**
 * Settings → Mobile app: the Android app that ships with the website (lib/mobile-app.ts). Staff
 * download it straight from /app, the sign-in page and the dashboard; nothing to upload.
 */
export function MobileAppSection({ app, problem }: { app: AndroidApp | null; problem: string | null }) {
  const [link, setLink] = useState("/app/download");
  useEffect(() => setLink(`${window.location.origin}/app/download`), []);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it.");
    }
  };

  return (
    <SettingsSection
      title="Android app"
      description="The app comes with the website. Staff download it straight from the sign-in page, the dashboard or the link below, and phones that already have it are offered each newer version as an update."
    >
      <SettingsCard>
        <div className="space-y-1.5">
          <p className="text-label text-ink">Download link</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-full bg-glass px-4 py-2 text-body text-ink-2 ring-1 ring-line ring-inset">{link}</code>
            <Button variant="outline" onClick={copyLink}>
              <Copy aria-hidden />
              Copy link
            </Button>
          </div>
          <p className="text-caption text-ink-3">Opening the link on a phone downloads the app straight away. Share it with staff; anyone with it can download the app, which holds no data until the person signs in.</p>
        </div>

        <div className="rounded-lg bg-glass px-4 py-3 ring-1 ring-line ring-inset">
          {app ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-body font-medium text-ink tabular-nums">
                    Version {app.version} <span className="font-normal text-ink-3">· build {app.versionCode}</span>
                  </p>
                  <p className="text-caption text-ink-3 tabular-nums">
                    {fileSize(app.size)} · added {formatDate(istDate(new Date(app.uploadedAt)))}, {formatTime(app.uploadedAt)}
                  </p>
                  {app.serverUrl && <p className="truncate text-caption text-ink-3">Talks to {new URL(app.serverUrl).origin}</p>}
                </div>
                {!problem && (
                  <Button asChild variant="outline">
                    <a href="/app/download" download>
                      <Download aria-hidden />
                      Download
                    </a>
                  </Button>
                )}
              </div>
              {problem && (
                <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
                  <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span>Staff can&apos;t download this file. {problem}</span>
                </p>
              )}
            </div>
          ) : (
            <p className="text-body text-ink-2">The app isn&apos;t in the website yet, so the download buttons are hidden.</p>
          )}
        </div>

        <p className="text-caption text-ink-3">
          New version: in native-app, run <code>npm run bundle:android</code> with a higher <code>VERSION_CODE</code>. It puts the app into the website
          (or run <code>npm run publish:apk</code> here). Then deploy the website as usual.
        </p>
      </SettingsCard>
    </SettingsSection>
  );
}
