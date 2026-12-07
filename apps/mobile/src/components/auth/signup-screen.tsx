import { useRef, useState } from "react";
import { View, type TextInput } from "react-native";

import { AuthField, EmailField } from "./auth-field";
import { AuthFrame } from "./auth-frame";
import { AuthLinkLine } from "./auth-link";
import { SubmitButton } from "./submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { emailError, formErrors, newPasswordError, requiredError } from "@/features/auth/fields";
import { useSignUp } from "@/features/auth/use-auth-mutations";
import { useAuthNavigation } from "@/features/auth/use-auth-navigation";

type Field = "name" | "email" | "password";

/** Create an account, as the web `BrowserSignupForm`. It then asks the person to verify. */
export function SignupScreen() {
  const navigation = useAuthNavigation();
  const { continuation, invitation } = navigation;
  const [values, setValues] = useState({ name: "", email: continuation.email ?? "", password: "" });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>();
  const emailInput = useRef<TextInput>(null);
  const passwordInput = useRef<TextInput>(null);
  const signup = useSignUp(continuation);
  const check = (next: typeof values) =>
    formErrors({
      name: requiredError(next.name, "Enter your name."),
      email: emailError(next.email),
      password: newPasswordError(next.password, "Choose a password."),
    });
  const change = (field: Field) => (value: string) => {
    const next = { ...values, [field]: value };
    setValues(next);
    if (errors?.[field]) setErrors({ ...errors, [field]: check(next)?.[field] });
  };
  const submit = () => {
    if (signup.isPending) return;
    const invalid = check(values);
    setErrors(invalid);
    if (invalid) return;
    signup.mutate(values, { onSuccess: (email) => navigation.replace("verify", email) });
  };
  return (
    <AuthFrame
      title={invitation ? "Create an account to join your team" : "Create your account"}
      description={
        invitation
          ? "Use the email address that received the invitation. After you verify your email and sign in, you can accept it."
          : undefined
      }
      footer={
        <AuthLinkLine
          text="Already have an account?"
          link="Sign in"
          onPress={() => navigation.replace("login", values.email.trim())}
        />
      }
    >
      <View className="gap-4">
        <AuthField
          label="Name"
          value={values.name}
          onChangeText={change("name")}
          error={errors?.name}
          autoFocus
          autoComplete="name"
          textContentType="name"
          autoCapitalize="words"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => emailInput.current?.focus()}
        />
        <EmailField
          ref={emailInput}
          value={values.email}
          onChangeText={change("email")}
          error={errors?.email}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordInput.current?.focus()}
        />
        <AuthField
          ref={passwordInput}
          label="Password"
          description="Use at least 8 characters."
          password
          value={values.password}
          onChangeText={change("password")}
          error={errors?.password}
          autoComplete="new-password"
          textContentType="newPassword"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        <FormMessage
          error={signup.error}
          errorDescription="We couldn’t create your account. Please try again."
        />
        <SubmitButton label="Create account" pending={signup.isPending} onPress={submit} />
      </View>
    </AuthFrame>
  );
}
