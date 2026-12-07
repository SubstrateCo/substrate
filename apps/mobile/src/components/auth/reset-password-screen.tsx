import { useRef, useState } from "react";
import { View, type TextInput } from "react-native";

import { AuthField } from "./auth-field";
import { AuthFrame } from "./auth-frame";
import { AuthLink, AuthLinkLine } from "./auth-link";
import { SubmitButton } from "./submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { formErrors, newPasswordError } from "@/features/auth/fields";
import { useResetPassword } from "@/features/auth/use-auth-mutations";
import { useAuthNavigation } from "@/features/auth/use-auth-navigation";

function confirmError(password: string, confirm: string) {
  const missing = newPasswordError(confirm, "Enter the new password again.");
  if (missing) return missing;
  return confirm !== password ? "The passwords don’t match." : undefined;
}

/** Choose a new password from an emailed link, as the web `ResetPasswordForm`. */
export function ResetPasswordScreen() {
  const navigation = useAuthNavigation();
  const reset = useResetPassword(navigation.token);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>();
  const confirmInput = useRef<TextInput>(null);
  const backToSignIn = (
    <AuthLink label="Back to sign in" onPress={() => navigation.replace("login")} />
  );
  if (!navigation.token || navigation.error)
    return (
      <AuthFrame
        title="This reset link doesn’t work"
        description="It may have expired or already been used."
        footer={backToSignIn}
      >
        <SubmitButton label="Request a new link" onPress={() => navigation.replace("forgot")} />
      </AuthFrame>
    );
  if (reset.isSuccess)
    return (
      <AuthFrame title="Password changed">
        <SubmitButton label="Sign in" onPress={() => navigation.replace("login")} />
      </AuthFrame>
    );
  const check = (next: { password: string; confirm: string }) =>
    formErrors({
      password: newPasswordError(next.password, "Choose a new password."),
      confirm: confirmError(next.password, next.confirm),
    });
  const submit = () => {
    if (reset.isPending) return;
    const invalid = check({ password, confirm });
    setErrors(invalid);
    if (!invalid) reset.mutate(password);
  };
  return (
    <AuthFrame
      title="Choose a new password"
      footer={
        <AuthLinkLine
          text="Link not working?"
          link="Request a new link"
          onPress={() => navigation.replace("forgot")}
        />
      }
    >
      <View className="gap-4">
        <AuthField
          label="New password"
          description="Use at least 8 characters."
          password
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            if (errors) setErrors(check({ password: value, confirm }) ?? undefined);
          }}
          error={errors?.password}
          autoFocus
          autoComplete="new-password"
          textContentType="newPassword"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => confirmInput.current?.focus()}
        />
        <AuthField
          ref={confirmInput}
          label="Confirm password"
          password
          value={confirm}
          onChangeText={(value) => {
            setConfirm(value);
            if (errors) setErrors(check({ password, confirm: value }) ?? undefined);
          }}
          error={errors?.confirm}
          autoComplete="new-password"
          textContentType="newPassword"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        <FormMessage
          error={reset.error}
          errorDescription="We couldn’t reset your password. Try again, or request a new reset link."
        />
        <SubmitButton label="Save new password" pending={reset.isPending} onPress={submit} />
      </View>
    </AuthFrame>
  );
}
