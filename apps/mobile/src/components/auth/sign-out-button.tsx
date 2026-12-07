import { ActivityIndicator } from "react-native";

import { AuthNavButton } from "./auth-link";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useSignOut } from "@/features/auth/use-auth-mutations";
import { captureToast } from "@/lib/toast";
import { router } from "expo-router";
import { LogOut } from "lucide-react-native";

/** Signs out and returns to sign-in, as the web `SignOutButton` in a guest page's header. */
export function SignOutButton() {
  const signOut = useSignOut();
  return (
    <AuthNavButton
      disabled={signOut.isPending}
      onPress={() => {
        const feedback = captureToast();
        signOut.mutate(undefined, {
          onSuccess: () => router.replace("/login"),
          onError: () => feedback.error("We couldn’t sign you out. Please try again."),
        });
      }}
    >
      {signOut.isPending ? (
        <ActivityIndicator size="small" />
      ) : (
        <Icon as={LogOut} className="size-4 text-muted-foreground" />
      )}
      <Text className="text-muted-foreground">Sign out</Text>
    </AuthNavButton>
  );
}
