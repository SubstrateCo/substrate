import {
  hasGoogleProduct,
  parseGrantedScopes,
  type GoogleProduct,
} from "@substrate/contracts/integrations/google";

import { GoogleError, GoogleReauthRequired, GoogleScopeMissing, GoogleUnavailable } from "./errors";
import { withGoogleRefreshFailure } from "./refresh";
import { APIError } from "better-auth/api";
import { z } from "zod";

const betterAuthCode = z
  .enum(["ACCOUNT_NOT_FOUND", "REFRESH_TOKEN_NOT_FOUND", "PROVIDER_NOT_SUPPORTED", "OTHER"])
  .catch("OTHER");

export interface GoogleTokenSource {
  api: {
    getAccessToken(input: {
      body: { accountId: string; userId: string };
    }): Promise<{ accessToken?: string; scopes: string[] }>;
    refreshToken(input: {
      body: { accountId: string; userId: string };
    }): Promise<{ accessToken?: string; scope?: string | null }>;
  };
}

export async function googleAccessToken(input: {
  auth: GoogleTokenSource;
  userId: string;
  accountId: string;
  product: GoogleProduct;
  forceRefresh?: boolean;
}): Promise<string> {
  const { auth, userId, accountId, product } = input;
  let tokens: Awaited<ReturnType<GoogleTokenSource["api"]["getAccessToken"]>>;
  try {
    // Without request headers Better Auth trusts `userId` and selects the account by its
    // `account.id` among that user's accounts only.
    tokens = await withGoogleRefreshFailure(async () => {
      if (input.forceRefresh) {
        const refreshed = await auth.api.refreshToken({ body: { accountId, userId } });
        return {
          accessToken: refreshed.accessToken,
          scopes: parseGrantedScopes(refreshed.scope ?? null),
        };
      }
      return auth.api.getAccessToken({ body: { accountId, userId } });
    });
  } catch (error) {
    if (error instanceof GoogleError) throw error;
    throw credentialFailure(
      betterAuthCode.parse(error instanceof APIError ? error.body?.code : undefined),
    );
  }
  if (!tokens.accessToken) throw new GoogleReauthRequired();
  if (!hasGoogleProduct(tokens.scopes.join(","), product)) throw new GoogleScopeMissing(product);
  return tokens.accessToken;
}

function credentialFailure(code: z.output<typeof betterAuthCode>) {
  switch (code) {
    case "ACCOUNT_NOT_FOUND":
    case "REFRESH_TOKEN_NOT_FOUND":
      return new GoogleReauthRequired();
    case "PROVIDER_NOT_SUPPORTED":
      return new GoogleUnavailable("provider_not_configured", "Google is not configured.");
    case "OTHER":
      return new GoogleUnavailable("credential_unavailable", "Google tokens are unavailable.");
  }
}
