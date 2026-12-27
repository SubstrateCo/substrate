import { authError } from "@substrate/contracts/auth/error";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { authActionLifetime, authActionOptions } from "./action-options";
import { signOutAndClear } from "./sign-out";
import { authClient } from "@/api/auth/client";
import { unwrapVoid } from "@/api/auth/result";
import { signInWithRequest } from "@/lib/auth/oauth-query";
import type { ElectronAuthorization } from "@/lib/desktop/authorization-query";
import { isDesktop } from "@/lib/desktop/bridges";
import { disablePush } from "@/lib/push/browser";
import { clearIncomingShares } from "@/lib/sharing/browser-store";
import { z } from "zod";

/** The OAuth provider's answer to a sign-in that carried its signed request: where to go next. */
const oauthContinuation = z.object({ redirect: z.literal(true), url: z.url() });

export function useEmailLogin() {
  const client = useQueryClient();
  return useMutation({
    ...authActionLifetime,
    mutationFn: async (input: {
      email: string;
      password: string;
      callbackURL: string;
      query: ElectronAuthorization | undefined;
      /** The provider's signed request, when it sent the browser here to sign in. */
      oauthQuery?: string;
    }): Promise<{
      verificationRequired: boolean;
      continueTo?: string;
      requestRefused?: boolean;
    }> => {
      const { query, oauthQuery, ...credentials } = input;
      // With the signed request, the provider continues the authorization after sign-in. If it
      // refuses only the request, the sign-in runs again without it (`signInWithRequest`).
      const { result, requestRefused } = await signInWithRequest((signed) => {
        const body = { ...credentials, oauth_query: signed };
        return authClient.signIn.email({ ...body, fetchOptions: { query } });
      }, oauthQuery);
      if (result.error) {
        if (result.error.code === "EMAIL_NOT_VERIFIED")
          return { verificationRequired: true, requestRefused };
        throw authError(result.error);
      }
      client.clear();
      return {
        verificationRequired: false,
        continueTo: oauthContinuation.safeParse(result.data).data?.url,
        requestRefused,
      };
    },
  });
}

export function useEmailSignup() {
  return useMutation(
    authActionOptions(
      (input: {
        name: string;
        email: string;
        password: string;
        callbackURL: string;
        query: ElectronAuthorization | undefined;
      }) => {
        const { query, ...account } = input;
        return unwrapVoid(authClient.signUp.email({ ...account, fetchOptions: { query } }));
      },
    ),
  );
}

export function useRequestPasswordReset(redirectTo: string) {
  return useMutation(
    authActionOptions((email: string) =>
      unwrapVoid(authClient.requestPasswordReset({ email, redirectTo })),
    ),
  );
}

export function useResetPassword(token: string) {
  const client = useQueryClient();
  return useMutation({
    ...authActionLifetime,
    mutationFn: async (newPassword: string) => {
      await unwrapVoid(authClient.resetPassword({ token, newPassword }));
      client.clear();
    },
  });
}

export function useSendVerificationEmail(callbackURL: (email: string) => string) {
  return useMutation({
    mutationFn: (email: string) =>
      unwrapVoid(
        authClient.sendVerificationEmail({
          email,
          callbackURL: callbackURL(email),
        }),
      ),
  });
}

export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    meta: { errorMessage: "We couldn't sign you out. Please try again." },
    mutationFn: () => {
      const desktop = isDesktop();
      return signOutAndClear(
        client,
        async () => {
          if (desktop) return window.signOut!();
          await clearIncomingShares();
          // The next account in this browser must turn push on itself.
          await disablePush().catch(() => {
            console.warn("Could not disable push notifications during sign-out.");
          });
          await unwrapVoid(authClient.signOut());
        },
        desktop,
      );
    },
  });
}
