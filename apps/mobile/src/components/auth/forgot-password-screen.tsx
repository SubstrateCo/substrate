import { useState } from "react";
import { View } from "react-native";

import { EmailField } from "./auth-field";
import { AuthFrame } from "./auth-frame";
import { AuthLink } from "./auth-link";
import { SubmitButton } from "./submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { emailError } from "@/features/auth/fields";
import { useRequestPasswordReset } from "@/features/auth/use-auth-mutations";
import { useAuthNavigation } from "@/features/auth/use-auth-navigation";

/** Ask for a reset link, as the web `ForgotPasswordForm`. */
export function ForgotPasswordScreen() {
  const navigation = useAuthNavigation();
  const [email, setEmail] = useState(navigation.continuation.email ?? "");
  const [error, setError] = useState<string>();
  const reset = useRequestPasswordReset(navigation.continuation);
  const footer = (
    <AuthLink label="Back to sign in" onPress={() => navigation.replace("login", email.trim())} />
  );
  if (reset.isSuccess)
    return (
      <AuthFrame
        title="Check your inbox"
        description="If an account exists for that email, we sent a link to choose a new password."
        footer={footer}
      >
        <SubmitButton
          variant="outline"
          label="Use a different email"
          onPress={() => reset.reset()}
        />
      </AuthFrame>
    );
  const submit = () => {
    if (reset.isPending) return;
    const invalid = emailError(email);
    setError(invalid);
    if (!invalid) reset.mutate(email);
  };
  return (
    <AuthFrame title="Reset your password" footer={footer}>
      <View className="gap-4">
        <EmailField
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            if (error) setError(emailError(value));
          }}
          error={error}
          autoFocus
          returnKeyType="send"
          onSubmitEditing={submit}
        />
        <FormMessage
          error={reset.error}
          errorDescription="We couldn’t send a reset link. Please try again."
        />
        <SubmitButton label="Send reset link" pending={reset.isPending} onPress={submit} />
      </View>
    </AuthFrame>
  );
}
