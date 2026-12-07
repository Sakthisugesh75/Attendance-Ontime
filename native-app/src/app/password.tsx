import { useRouter } from "expo-router";
import { Alert } from "react-native";
import { BackHeader } from "@/components/back-header";
import { PasswordForm } from "@/components/password-form";
import { Screen } from "@/components/ui/screen";

export default function Password() {
  const router = useRouter();
  return (
    <Screen dock={false}>
      <BackHeader title="Change password" sub="Your other devices will be signed out." />
      <PasswordForm
        onDone={() => {
          Alert.alert("Password changed", "Your other devices were signed out.");
          router.back();
        }}
      />
    </Screen>
  );
}
