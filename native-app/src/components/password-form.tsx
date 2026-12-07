import { KeyRound } from "lucide-react-native";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Banner, Field } from "@/components/ui/misc";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { TokenPair } from "@/lib/types";

/** Same rules as the website: 8+ characters with a letter and a number. Signs other devices out. */
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const { passwordChanged } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const local = (): string | null => {
    if (!current) return "Enter your current password.";
    if (next.length < 8) return "Use at least 8 characters.";
    if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) return "Include a letter and a number.";
    if (next !== confirm) return "The new passwords don't match.";
    if (next === current) return "Choose a different password.";
    return null;
  };

  const submit = async () => {
    const problem = local();
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const r = await api<TokenPair & { message: string }>("/auth/password", { body: { currentPassword: current, newPassword: next, confirmPassword: confirm } });
      await passwordChanged(r);
      onDone?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't change the password. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 16 }}>
      <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" />
      <Field label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" hint="At least 8 characters, with a letter and a number." />
      <Field label="Type the new password again" value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" onSubmitEditing={submit} />
      {error && <Banner>{error}</Banner>}
      <Button label="Change password" icon={KeyRound} onPress={submit} loading={busy} />
    </Card>
  );
}
