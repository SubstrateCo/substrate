import type { RealtimeReceiver } from "@substrate/database/realtime";

import type { AuthSession } from "../../shared/scope/types";

export interface RealtimeSessionAPI {
  getSession(input: {
    headers: Headers;
    query: { disableCookieCache: true; disableRefresh: true };
  }): Promise<{
    user: Pick<AuthSession["user"], "id" | "emailVerified">;
    session: Pick<AuthSession["session"], "activeOrganizationId" | "expiresAt">;
  } | null>;
}

export function createRealtimeAuthenticator(
  api: RealtimeSessionAPI,
  resolveReceiver: (identity: {
    userId: string;
    organizationId: string | null;
  }) => Promise<RealtimeReceiver | null>,
) {
  return async (headers: Headers, organizationId: string | null) => {
    const session = await api.getSession({
      headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (
      !session ||
      !session.user.emailVerified ||
      (organizationId !== null && session.session.activeOrganizationId !== organizationId)
    )
      return null;
    const receiver = await resolveReceiver({ userId: session.user.id, organizationId });
    return (
      receiver && {
        ...receiver,
        sessionExpiresAt: new Date(session.session.expiresAt).getTime(),
      }
    );
  };
}
