import { Download } from "lucide-react";
import { headers } from "next/headers";
import { Button } from "@/components/ui/button";
import { fileSize } from "@/lib/file-size";
import { androidApp } from "@/lib/mobile-app";
import { safeNextPath } from "@/lib/safe-next";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safeNext = safeNextPath(next);
  // Offer the Android app, except inside the app itself and on iPhones.
  const ua = (await headers()).get("user-agent") ?? "";
  const offer = !ua.includes("AttendanceDeskApp") && !/iPhone|iPad|iPod/i.test(ua);
  const app = offer ? await androidApp() : null;
  return (
    <>
      <LoginForm next={safeNext} />
      {app && (
        <div className="mt-5 space-y-1.5 border-t border-line pt-4 text-center">
          <Button asChild variant="outline" className="w-full">
            <a href="/app/download" download>
              <Download aria-hidden />
              Download the Android app
            </a>
          </Button>
          <p className="text-caption text-ink-3 tabular-nums">
            Version {app.version} · {fileSize(app.size)} ·{" "}
            <a href="/app" className="underline underline-offset-4 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-brand">
              How to install
            </a>
          </p>
        </div>
      )}
    </>
  );
}
