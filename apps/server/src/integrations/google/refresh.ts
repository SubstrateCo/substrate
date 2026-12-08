import {
  GoogleRateLimited,
  GoogleReauthRequired,
  GoogleUnavailable,
  type GoogleError,
} from "./errors";
import { refreshAccessToken, type OAuth2Tokens } from "better-auth/oauth2";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

// Better Auth hides refresh errors behind a generic APIError. Keep only a safe category,
// scoped to the token call, so concurrent accounts cannot inherit each other's failure.
interface RefreshFailure {
  error?: GoogleError;
}
const refreshFailure = new AsyncLocalStorage<RefreshFailure>();
const oauthFailure = z.object({ error: z.string(), status: z.number() });
type OAuthFailure = z.output<typeof oauthFailure>;

function classifyRefreshFailure(failure: OAuthFailure | undefined): GoogleError {
  if (failure?.error === "invalid_grant" && (failure.status === 400 || failure.status === 401))
    return new GoogleReauthRequired();
  if (failure?.status === 429) return new GoogleRateLimited(null);
  return new GoogleUnavailable(
    failure ? `credential_http_${failure.status}` : "credential_unavailable",
    "Google token refresh is unavailable.",
    failure?.status,
  );
}

export function captureGoogleRefresh(
  refresh: (token: string) => Promise<OAuth2Tokens>,
): (token: string) => Promise<OAuth2Tokens> {
  return async (token) => {
    try {
      return await refresh(token);
    } catch (error) {
      const category = classifyRefreshFailure(oauthFailure.safeParse(error).data);
      const scope = refreshFailure.getStore();
      if (scope) scope.error = category;
      throw category;
    }
  };
}

export function googleTokenRefresh(options: { clientId: string; clientSecret: string }) {
  return captureGoogleRefresh((refreshToken) =>
    refreshAccessToken({
      refreshToken,
      options,
      tokenEndpoint: "https://oauth2.googleapis.com/token",
    }),
  );
}

export function withGoogleRefreshFailure<T>(call: () => Promise<T>): Promise<T> {
  const scope: RefreshFailure = {};
  return refreshFailure.run(scope, async () => {
    try {
      return await call();
    } catch (error) {
      throw scope.error ?? error;
    }
  });
}
