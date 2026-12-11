"use client";

import { useEffect } from "react";
import { logout } from "@/lib/actions/auth";
import { goodbyeMoment, welcomeMoment } from "@/lib/moments";
import { showMoment } from "./moment-host";

const WELCOME = "ad:welcome";

/** Called by the sign-in form just before it opens the app: the next page greets the person. */
export function markSignedIn() {
  try {
    sessionStorage.setItem(WELCOME, String(Date.now()));
  } catch {
    // Private mode: no greeting, nothing breaks.
  }
}

/** Mounted in the signed-in layout: plays the greeting once, right after signing in. */
export function WelcomeMoment({ firstName }: { firstName: string }) {
  useEffect(() => {
    try {
      const at = Number(sessionStorage.getItem(WELCOME));
      sessionStorage.removeItem(WELCOME);
      if (at && Date.now() - at < 30_000) showMoment(welcomeMoment(firstName));
    } catch {
      // Storage unavailable: skip the greeting.
    }
  }, [firstName]);
  return null;
}

/** Sign out with a goodbye card; it stays on screen while the sign-in page opens. */
export function signOutWithGoodbye() {
  showMoment(goodbyeMoment(), { persist: true });
  void logout();
}
