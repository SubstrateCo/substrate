import { useMutation } from "@tanstack/react-query";

import { authDestination } from "./navigation";
import { authChecked, authResult } from "./result";
import type { AuthContinuation } from "./types";
import { authClient } from "@/api/auth-client";
import { authCallback } from "@/auth/actions";
import { useAuth } from "@/auth/provider";

/** The app link an emailed link returns to, keeping the continuation. */
export function authCallbackURL(
  path: string,
  { email, destination, invitationId }: AuthContinuation,
) {
  const params = new URLSearchParams();
  const safeDestination = authDestination(destination);
  if (safeDestination) params.set("destination", safeDestination);
  if (invitationId) params.set("invitationId", invitationId);
  if (email) params.set("email", email.trim());
  return authCallback(`/${path}${params.size ? `?${params}` : ""}`);
}

/** Signs in. An unverified account resolves to `verify`, as the web's sign-in does. */
export function useSignIn() {
  const { refresh } = useAuth();
  return useMutation({
    mutationFn: async ({ email, password }: { email: string; password: string }) => {
      const result = await authClient.signIn.email({ email: email.trim(), password });
      if (result.error?.code === "EMAIL_NOT_VERIFIED") return "verify" as const;
      authChecked(result);
      const session = authResult(await authClient.getSession());
      if (!session.user.emailVerified) return "verify" as const;
      await refresh();
      return "authenticated" as const;
    },
  });
}

export function useSignUp(continuation: AuthContinuation) {
  return useMutation({
    mutationFn: async (input: { name: string; email: string; password: string }) => {
      const email = input.email.trim();
      authChecked(
        await authClient.signUp.email({
          name: input.name.trim(),
          email,
          password: input.password,
          callbackURL: authCallbackURL("login", { ...continuation, email }),
        }),
      );
      return email;
    },
  });
}

export function useRequestPasswordReset(continuation: AuthContinuation) {
  return useMutation({
    mutationFn: async (email: string) => {
      authChecked(
        await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: authCallbackURL("reset-password", continuation),
        }),
      );
    },
  });
}

export function useResetPassword(token: string | undefined) {
  return useMutation({
    mutationFn: async (newPassword: string) => {
      if (!token) throw new Error("This reset link is incomplete. Request a new one.");
      authChecked(await authClient.resetPassword({ token, newPassword }));
    },
  });
}

export function useSendVerificationEmail(continuation: AuthContinuation) {
  return useMutation({
    mutationFn: async (email: string) => {
      const address = email.trim();
      authChecked(
        await authClient.sendVerificationEmail({
          email: address,
          callbackURL: authCallbackURL("login", { ...continuation, email: address }),
        }),
      );
      return address;
    },
  });
}

/** Verifies an email from a link that reached the app with its token. */
export function useVerifyEmailToken() {
  const { refresh } = useAuth();
  return useMutation({
    mutationFn: async (token: string) => {
      authChecked(await authClient.verifyEmail({ query: { token } }));
      await refresh();
      const session = await authClient.getSession();
      return session.data?.user.emailVerified ? ("authenticated" as const) : ("verified" as const);
    },
  });
}

/** Signs out on this device and on the server. */
export function useSignOut() {
  const { signOut } = useAuth();
  return useMutation({ mutationFn: signOut });
}
