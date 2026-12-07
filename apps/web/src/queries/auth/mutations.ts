import { useMutation, useQueryClient } from "@tanstack/react-query";

import { authActionOptions } from "./action-options";
import { signOutAndClear } from "./sign-out";
import { authClient } from "@/api/auth/client";
import { authError } from "@/api/auth/error";
import { isDesktop } from "@/lib/desktop/auth";
import type { ElectronAuthorization } from "@/lib/desktop/authorization-query";
import { disablePush } from "@/lib/push/browser";
import { z } from "zod";

/** The OAuth provider's answer to a sign-in that carried its signed request: where to go next. */
const oauthContinuation = z.object({ redirect: z.literal(true), url: z.url() });

export function useEmailLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      email: string;
      password: string;
      callbackURL: string;
      query: ElectronAuthorization | undefined;
      /** The provider's signed request, when it sent the browser here to sign in. */
      oauthQuery?: string;
    }): Promise<{ verificationRequired: boolean; continueTo?: string }> => {
      const { query, oauthQuery, ...credentials } = input;
      // With the signed request, the provider continues the authorization after sign-in.
      const body = { ...credentials, oauth_query: oauthQuery };
      const result = await authClient.signIn.email({ ...body, fetchOptions: { query } });
      if (result.error) {
        if (result.error.code === "EMAIL_NOT_VERIFIED") return { verificationRequired: true };
        throw authError(result.error);
      }
      client.clear();
      return {
        verificationRequired: false,
        continueTo: oauthContinuation.safeParse(result.data).data?.url,
      };
    },
  });
}

export function useEmailSignup() {
  return useMutation(
    authActionOptions(
      async (input: {
        name: string;
        email: string;
        password: string;
        callbackURL: string;
        query: ElectronAuthorization | undefined;
      }) => {
        const { query, ...account } = input;
        const result = await authClient.signUp.email({ ...account, fetchOptions: { query } });
        if (result.error) throw authError(result.error);
      },
    ),
  );
}

export function useRequestPasswordReset(redirectTo: string) {
  return useMutation(
    authActionOptions(async (email: string) => {
      const result = await authClient.requestPasswordReset({ email, redirectTo });
      if (result.error) throw authError(result.error);
    }),
  );
}

export function useResetPassword(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (newPassword: string) => {
      const result = await authClient.resetPassword({ token, newPassword });
      if (result.error) throw authError(result.error);
      client.clear();
    },
  });
}

export function useSendVerificationEmail(callbackURL: (email: string) => string) {
  return useMutation({
    mutationFn: async (email: string) => {
      const result = await authClient.sendVerificationEmail({
        email,
        callbackURL: callbackURL(email),
      });
      if (result.error) throw authError(result.error);
    },
  });
}

export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => {
      const desktop = isDesktop();
      return signOutAndClear(
        client,
        async () => {
          if (desktop) return window.signOut!();
          // The next account in this browser must turn push on itself.
          await disablePush().catch(() => {});
          const result = await authClient.signOut();
          if (result.error) throw authError(result.error);
        },
        desktop,
      );
    },
  });
}
