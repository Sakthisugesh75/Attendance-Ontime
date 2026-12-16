"use client";

import { CircleAlert, Loader2, Smartphone, Trash2, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/layout/page-header";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { removeUserDevice } from "@/lib/actions/access";
import type { DeviceRow } from "@/lib/access/queries";
import { cn } from "@/lib/utils";

/** The phones an account has used the app on, each with its own remove / delete. */
export function UserDevices({ userId, name, devices, blocked }: { userId: number; name: string; devices: DeviceRow[]; blocked: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState<{ device: DeviceRow; mode: "remove" | "delete" } | null>(null);
  const [error, setError] = useState("");

  const run = () =>
    start(async () => {
      if (!confirm) return;
      setError("");
      const res = await removeUserDevice(userId, confirm.device.id, confirm.mode);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setConfirm(null);
      router.refresh();
    });

  if (!devices.length) {
    return (
      <EmptyState icon={Smartphone} title="No phones yet">
        {name} hasn&apos;t signed in to the mobile app on any phone.
      </EmptyState>
    );
  }

  return (
    <>
      {blocked && <p className="px-4 pt-3 text-caption text-ink-3 sm:px-6">{blocked}</p>}
      <ul className="divide-y divide-line">
        {devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
            <Smartphone aria-hidden className={cn("size-5 shrink-0", d.active ? "text-ink-2" : "text-ink-3")} />
            <div className="min-w-0 flex-1">
              <p className={cn("truncate text-body font-medium", d.active ? "text-ink" : "text-ink-3")}>{d.name}</p>
              <p className="text-caption text-ink-3">
                {d.detail && <>{d.detail} · </>}
                {d.state}
              </p>
              <p className="text-caption text-ink-3 tabular-nums">
                Added {d.added} · last used {d.lastSeen}
              </p>
            </div>
            <div className="flex gap-2">
              {d.active ? (
                <Button variant="outline" size="sm" className="max-md:h-11" disabled={!!blocked} onClick={() => setConfirm({ device: d, mode: "remove" })}>
                  <XCircle /> Remove
                </Button>
              ) : (
                <Button variant="ghost" size="sm" className="text-danger max-md:h-11" disabled={!!blocked} onClick={() => setConfirm({ device: d, mode: "delete" })}>
                  <Trash2 /> Delete
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <AlertDialog
        open={!!confirm}
        onOpenChange={(o) => {
          if (!o) {
            setConfirm(null);
            setError("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-title-3 text-ink">{confirm?.mode === "remove" ? `Remove ${confirm.device.name}?` : `Delete ${confirm?.device.name} from the list?`}</AlertDialogTitle>
            <AlertDialogDescription className="text-body text-ink-2">
              {confirm?.mode === "remove"
                ? `The app signs out on this phone straight away, and ${name} can sign in on another phone. Their password and website sign-in stay the same.`
                : "This phone is already signed out. Deleting it only removes it from this list; the audit log keeps a note."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={pending} aria-busy={pending} onClick={run}>
              {pending && <Loader2 className="animate-spin" />}
              {confirm?.mode === "remove" ? "Remove phone" : "Delete"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
