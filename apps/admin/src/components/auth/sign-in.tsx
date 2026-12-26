import { authError } from "@substrate/contracts/auth/error";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { authClient } from "@/api/auth/client";
import { AuthFrame } from "@/components/auth/auth-frame";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function SignIn({ onSecondFactor }: { onSecondFactor: () => void }) {
  const client = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const mutation = useMutation({
    mutationFn: async () => {
      const result = await authClient.signIn.email({
        email,
        password,
        callbackURL: window.location.origin,
      });
      if (result.error) {
        throw authError(result.error);
      }
      client.clear();
      setPassword("");
      if ("twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
        onSecondFactor();
        return;
      }
      await authClient.getSession({ query: { disableCookieCache: true } });
    },
  });

  return (
    <AuthFrame title="Sign in to admin" description="Use your existing Substrate operator account.">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate();
        }}
      >
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            type="email"
            autoComplete="username"
            required
            data-missing-message="Enter your email."
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={mutation.isPending}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            data-missing-message="Enter your password."
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={mutation.isPending}
          />
        </Field>
        <FormMessage error={mutation.error} />
        <div className="grid">
          <PendingButton type="submit" size="lg" pending={mutation.isPending}>
            Sign in
          </PendingButton>
        </div>
      </form>
    </AuthFrame>
  );
}
