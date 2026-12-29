import type { RealtimeReceiver } from "@substrate/database/realtime";

import { deviceBearerToken } from "../../shared/scope/device-bearer";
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
  authenticateDevice?: (
    headers: Headers,
    organizationId: string | null,
  ) => Promise<{
    userId: string;
    deviceId: string;
    organizationIds: string[];
    expiresAt: number;
  } | null>,
) {
  return async (headers: Headers, organizationId: string | null) => {
    if (deviceBearerToken(headers)) {
      const principal = await authenticateDevice?.(headers, organizationId);
      if (!principal) return null;
      const receiver = await resolveReceiver({ userId: principal.userId, organizationId });
      return (
        receiver && {
          ...receiver,
          sessionExpiresAt: principal.expiresAt,
          device: { deviceId: principal.deviceId, organizationIds: principal.organizationIds },
        }
      );
    }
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
