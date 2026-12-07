import { useRef, useState } from "react";
import { View, type TextInput } from "react-native";

import { AuthField, EmailField } from "./auth-field";
import { AuthFrame } from "./auth-frame";
import { AuthLink, AuthLinkLine } from "./auth-link";
import { SubmitButton } from "./submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { Text } from "@/components/ui/text";
import { emailError, formErrors, requiredError } from "@/features/auth/fields";
import { useSignIn } from "@/features/auth/use-auth-mutations";
import { useAuthNavigation } from "@/features/auth/use-auth-navigation";

/** Sign in, as the web `BrowserLoginForm`. An invitation link adds "Create account" first. */
export function LoginScreen() {
  const navigation = useAuthNavigation();
  const { continuation, invitation } = navigation;
  const [email, setEmail] = useState(continuation.email ?? "");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>();
  const passwordInput = useRef<TextInput>(null);
  const login = useSignIn();
  const submit = () => {
    if (login.isPending) return;
    const invalid = formErrors({
      email: emailError(email),
      password: requiredError(password, "Enter your password."),
    });
    setErrors(invalid);
    if (invalid) return;
    login.mutate(
      { email, password },
      {
        onSuccess: (result) => {
          setPassword("");
          // A signed-in person leaves through GuestRoute, which continues to the destination.
          if (result === "verify") navigation.replace("verify", email.trim());
        },
      },
    );
  };
  return (
    <AuthFrame
      title={invitation ? "Accept your invitation" : "Sign in"}
      description={
        invitation
          ? "New to Substrate? Create an account first, then verify your email to accept your invitation."
          : undefined
      }
      footer={
        invitation ? undefined : (
          <AuthLinkLine
            text="New to Substrate?"
            link="Create account"
            onPress={() => navigation.open("signup", email.trim())}
          />
        )
      }
    >
      {invitation ? (
        <View className="gap-6">
          <SubmitButton
            label="Create account to accept invitation"
            onPress={() => navigation.open("signup", email.trim())}
          />
          <Text className="text-sm text-muted-foreground">
            Already have an account? Sign in below.
          </Text>
        </View>
      ) : null}
      <View className="gap-4">
        <EmailField
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            if (errors?.email) setErrors({ ...errors, email: emailError(value) });
          }}
          error={errors?.email}
          autoFocus={!continuation.email}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordInput.current?.focus()}
        />
        <AuthField
          ref={passwordInput}
          label="Password"
          password
          labelAction={
            <AuthLink
              muted
              label="Forgot password?"
              onPress={() => navigation.open("forgot", email.trim())}
            />
          }
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            if (errors?.password) setErrors({ ...errors, password: undefined });
          }}
          error={errors?.password}
          autoFocus={!!continuation.email}
          autoComplete="current-password"
          textContentType="password"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        <FormMessage
          error={login.error}
          errorDescription="We couldn’t sign you in. Check your details and try again."
        />
        <SubmitButton
          label="Sign in"
          variant={invitation ? "outline" : "default"}
          pending={login.isPending}
          onPress={submit}
        />
      </View>
    </AuthFrame>
  );
}
