import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import {
  api,
  clearTokens,
  hasStoredSignIn,
  onMustChangePassword,
  onSignedOut,
  publicPost,
  refresh,
  saveTokens,
} from "./api";
import { biometricUnlockOn, confirmIdentity } from "./biometrics";
import { deviceInfo } from "./device";
import {
  createDeviceKey,
  deleteDeviceKey,
  proveCurrentKey,
} from "./device-key";
import type { TokenPair } from "./types";

/**
 * Sign-in state for the whole app.
 *  loading    : reading the stored sign-in
 *  signedOut  : show the sign-in screen (with `notice` explaining why, if the server ended it)
 *  locked     : signed in, waiting for the fingerprint (cold start, or 5 minutes in the background)
 *  signedIn   : go; `mustChangePassword` sends them to the new-password screen first
 */
type Status = "loading" | "signedOut" | "locked" | "signedIn";

interface AuthValue {
  status: Status;
  /** Locked after 5 minutes in the background (not at a cold start): the lock covers the open screens instead of replacing them */
  lockKeepsScreens: boolean;
  mustChangePassword: boolean;
  notice: string | null;
  /** `code`: the authenticator or recovery code, once the server answered "two_step" */
  signIn: (
    identifier: string,
    password: string,
    code?: string,
  ) => Promise<void>;
  signOut: () => Promise<void>;
  unlock: () => Promise<string | null>;
  passwordChanged: (t: TokenPair) => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);
const LOCK_AFTER_MS = 5 * 60 * 1000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>("loading");
  // Set when a signed-in app locks in the background. Only read while locked, and the only other lock
  // is at a cold start (a fresh app, so false), so it never needs resetting.
  const [lockKeepsScreens, setLockKeepsScreens] = useState(false);
  // The current status for the background listener (it's registered once).
  const statusNow = useRef<Status>("loading");
  useEffect(() => {
    statusNow.current = status;
  }, [status]);
  const [mustChangePassword, setMustChange] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const backgroundAt = useRef<number | null>(null);

  const endSession = useCallback(
    (message: string | null) => {
      queryClient.clear();
      setMustChange(false);
      setNotice(message);
      setStatus("signedOut");
    },
    [queryClient],
  );

  useEffect(() => {
    onSignedOut((message) => endSession(message));
    onMustChangePassword(() => setMustChange(true));
    (async () => {
      if (!(await hasStoredSignIn())) return setStatus("signedOut");
      if (await biometricUnlockOn()) return setStatus("locked");
      // Refresh now so a signed-out phone lands on the sign-in screen, not on an empty home.
      try {
        setStatus((await refresh()) ? "signedIn" : "signedOut");
      } catch {
        setStatus("signedIn"); // offline: open with what's cached; calls retry later
      }
    })();
  }, [endSession]);

  // Lock again after 5 minutes in the background (when fingerprint unlock is on).
  useEffect(() => {
    const sub = AppState.addEventListener("change", async (state) => {
      if (state === "background") backgroundAt.current = Date.now();
      if (
        state === "active" &&
        backgroundAt.current &&
        Date.now() - backgroundAt.current > LOCK_AFTER_MS &&
        (await biometricUnlockOn())
      ) {
        // Only a signed-in app locks here; the screens stay mounted under the lock.
        if (statusNow.current === "signedIn") {
          setLockKeepsScreens(true);
          setStatus("locked");
        }
      }
      if (state === "active") backgroundAt.current = null;
    });
    return () => sub.remove();
  }, []);

  const signIn = useCallback(
    async (identifier: string, password: string, code?: string) => {
      const device = await deviceInfo();
      // A new hardware key for this sign-in, certified for the server's one-time challenge.
      const { challenge } = await publicPost<{ challenge: string }>(
        "/auth/challenge",
        {},
      );
      // Before the new key replaces it: the current key (if any) vouches for this sign-in.
      const previousKeyProof = await proveCurrentKey(challenge);
      const key = await createDeviceKey(challenge);
      const r = await publicPost<TokenPair & { mustChangePassword: boolean }>(
        "/auth/login",
        {
          identifier,
          password,
          ...device,
          challenge,
          ...key,
          ...(previousKeyProof ? { previousKeyProof } : {}),
          ...(code ? { code } : {}),
        },
      );
      await saveTokens(r);
      setNotice(null);
      setMustChange(r.mustChangePassword);
      setStatus("signedIn");
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      // Offline: the stored sign-in is still removed below.
    }
    await clearTokens();
    await deleteDeviceKey();
    endSession(null);
  }, [endSession]);

  const unlock = useCallback(async () => {
    const r = await confirmIdentity("Unlock Attendance Desk");
    if (!r.ok) return r.message;
    try {
      setStatus((await refresh()) ? "signedIn" : "signedOut");
    } catch {
      setStatus("signedIn");
    }
    return null;
  }, []);

  const passwordChanged = useCallback(
    async (t: TokenPair) => {
      await saveTokens(t);
      setMustChange(false);
      await queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const value = useMemo(
    () => ({
      status,
      lockKeepsScreens,
      mustChangePassword,
      notice,
      signIn,
      signOut,
      unlock,
      passwordChanged,
    }),
    [
      status,
      lockKeepsScreens,
      mustChangePassword,
      notice,
      signIn,
      signOut,
      unlock,
      passwordChanged,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
