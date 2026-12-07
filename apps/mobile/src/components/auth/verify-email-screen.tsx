import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { EmailField } from "./auth-field";
import { AuthFrame } from "./auth-frame";
import { AuthLink } from "./auth-link";
import { SubmitButton } from "./submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { Text } from "@/components/ui/text";
import { emailError } from "@/features/auth/fields";
import { useSendVerificationEmail, useVerifyEmailToken } from "@/features/auth/use-auth-mutations";
import { useAuthNavigation } from "@/features/auth/use-auth-navigation";

const verifyCopy = {
  title: "Verify your email",
  description: "Open the link we emailed you to finish setting up your account.",
  action: "Resend verification email",
};

const invalidLinkCopy = {
  title: "This verification link doesn’t work",
  description:
    "It may have expired or already been used. Send a new one and open it from your inbox.",
  action: "Send a new link",
};

/**
 * Verify an email, as the web `VerifyEmailScreen`: resend the link, or, when the app opened with
 * the link's token, verify it here. `email` is the signed-in person's when they are not verified.
 */
export function VerifyEmailScreen({ email: accountEmail }: { email?: string }) {
  const navigation = useAuthNavigation();
  const [email, setEmail] = useState(accountEmail ?? navigation.continuation.email ?? "");
  const [error, setError] = useState<string>();
  const resend = useSendVerificationEmail(navigation.continuation);
  const verify = useVerifyEmailToken();
  const started = useRef<string | undefined>(undefined);
  const { token, error: linkError, finish, replace } = navigation;
  const { mutate } = verify;
  useEffect(() => {
    if (!token || linkError || started.current === token) return;
    started.current = token;
    mutate(token, {
      onSuccess: (result) => (result === "authenticated" ? finish() : replace("login")),
    });
  }, [token, linkError, mutate, finish, replace]);

  const footer = (
    <AuthLink label="Back to sign in" onPress={() => navigation.replace("login", email.trim())} />
  );
  if (token && !linkError && !verify.isError)
    return (
      <AuthFrame title="Verify your email">
        <View role="status" className="flex-row items-center gap-2">
          <ActivityIndicator size="small" />
          <Text className="text-sm text-muted-foreground">Verifying your email.</Text>
        </View>
      </AuthFrame>
    );
  const sentTo = resend.isSuccess ? resend.data : undefined;
  if (sentTo)
    return (
      <AuthFrame
        title="Check your inbox"
        description={
          <Text className="text-sm text-muted-foreground">
            {"We sent a new verification link to "}
            <Text className="text-sm font-medium text-foreground">{sentTo}</Text>. Open it, then
            sign in. Check your spam folder if it doesn’t arrive.
          </Text>
        }
        footer={footer}
      >
        <SubmitButton
          variant="outline"
          label="Use a different email"
          onPress={() => resend.reset()}
        />
      </AuthFrame>
    );
  const copy = linkError || verify.isError ? invalidLinkCopy : verifyCopy;
  const submit = () => {
    if (resend.isPending) return;
    const invalid = emailError(email);
    setError(invalid);
    if (!invalid) resend.mutate(email);
  };
  return (
    <AuthFrame title={copy.title} description={copy.description} footer={footer}>
      <View className="gap-4">
        <EmailField
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            if (error) setError(emailError(value));
          }}
          error={error}
          returnKeyType="send"
          onSubmitEditing={submit}
        />
        <FormMessage
          error={resend.error}
          errorDescription="We couldn’t send a verification email. Please try again."
        />
        <SubmitButton label={copy.action} pending={resend.isPending} onPress={submit} />
      </View>
    </AuthFrame>
  );
}
