import { PasswordForm } from "@/components/password-form";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { useAuth } from "@/lib/auth";

/** First sign-in with a temporary password: a new one is needed before anything else. */
export default function ChangePassword() {
  const { signOut } = useAuth();
  return (
    <Screen dock={false}>
      <Heading title="Choose a new password" sub="HR gave you a temporary password. Pick your own to continue." />
      <PasswordForm />
      <Button label="Sign out" variant="ghost" onPress={signOut} />
    </Screen>
  );
}
