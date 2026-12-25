import {
  externalMcpAssistantId,
  externalMcpUrl,
  joinsByOAuth,
  type ExternalAssistantConfiguration,
  type ExternalAssistantConsentContext,
  type ExternalAssistantConsentResult,
  type ExternalAssistantRequestStatus,
} from "@substrate/contracts/external-assistants";
import {
  disconnectExternalOAuth,
  ensureExternalOAuthResource,
  externalOAuthClientName,
  externalOAuthConsentTarget,
  recordExternalOAuthConsent,
  type ExternalConsentRefusal,
} from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import type { ExternalOAuthGateway } from "../../auth/external-oauth";
import type { CommittedPublisher } from "../../shared/committed";
import type { IdentityScope, WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { APIError } from "better-auth/api";

const expired = () =>
  new ServiceError(
    "INVALID_INPUT",
    "This sign-in link is not valid or has expired. Start again from your assistant.",
  );

const used = () =>
  new ServiceError(
    "CONFLICT",
    "This connection request was already used. Go back to the assistant and connect again.",
  );

const refusals: Record<ExternalConsentRefusal, () => ServiceError> = {
  unavailable: () =>
    new ServiceError(
      "NOT_FOUND",
      "This assistant isn't available to your account. Sign in with the account that added it.",
    ),
  off: () =>
    new ServiceError("FORBIDDEN", "This assistant is off. Turn it on in its settings first."),
  not_oauth: () =>
    new ServiceError("FORBIDDEN", "This assistant connects with a key, not with a sign-in."),
};

/** The origin a client's metadata URL is on. A client ID that is not a URL stands for itself. */
const clientOrigin = (clientId: string) => URL.parse(clientId)?.origin ?? clientId;

/**
 * The OAuth side of external assistants: the consent page's context and decision for the signed-in
 * user, and the owner's Disconnect. The signed request is verified before anything in it is read.
 */
export function createExternalAssistantOAuthService({
  db,
  publish,
  apiURL,
  gateway,
}: {
  db: Database;
  publish: CommittedPublisher;
  /** The server's public base URL, where each assistant's MCP URL starts. */
  apiURL: string;
  gateway: Pick<
    ExternalOAuthGateway,
    "verifySignedQuery" | "usedSignedQuery" | "claimSignedQuery" | "consent"
  >;
}) {
  /** The assistant a verified request asks for, if the signed-in user may allow it. */
  async function consentTarget(scope: IdentityScope, oauthQuery: string) {
    if (!(await gateway.verifySignedQuery(oauthQuery))) throw expired();
    if (await gateway.usedSignedQuery(oauthQuery)) throw used();
    const request = new URLSearchParams(oauthQuery);
    const clientId = request.get("client_id");
    const resources = request.getAll("resource");
    // One connection is for one assistant: a request for several resources is not offered.
    const assistantId =
      resources.length === 1 ? externalMcpAssistantId(apiURL, resources[0]!) : undefined;
    if (!clientId || !assistantId) throw refusals.unavailable();
    const target = await externalOAuthConsentTarget(db, scope.userId, assistantId);
    if (target.refused) throw refusals[target.refused]();
    return { ...target, clientId, identifier: resources[0]! };
  }
  return {
    /**
     * For the sign-in page, before it asks for credentials: whether this exact string is a
     * request the provider accepts now. Only the provider's own signature and expiry check runs:
     * no session, nothing about the client, resource or assistant; only whether this exact
     * request was already decided. A request that fails with a past `exp` is `expired`, any
     * other failure `invalid`; all but `valid` need a new request.
     */
    requestStatus(this: void, oauthQuery: string) {
      return serviceResult(async (): Promise<ExternalAssistantRequestStatus> => {
        if (await gateway.verifySignedQuery(oauthQuery))
          return { status: (await gateway.usedSignedQuery(oauthQuery)) ? "used" : "valid" };
        const expiry = Number(new URLSearchParams(oauthQuery).get("exp"));
        const past = Number.isFinite(expiry) && expiry > 0 && expiry * 1000 < Date.now();
        return { status: past ? "expired" : "invalid" };
      });
    },
    context(this: void, scope: IdentityScope, oauthQuery: string) {
      return serviceResult(async (): Promise<ExternalAssistantConsentContext> => {
        const target = await consentTarget(scope, oauthQuery);
        return {
          client: {
            name: await externalOAuthClientName(db, target.clientId),
            origin: clientOrigin(target.clientId),
          },
          workspace: { name: target.workspaceName },
          assistant: target.assistant,
        };
      });
    },
    /**
     * Allow: checks the owner again, lets the provider store the consent and issue its code, then
     * starts the connection and tells the owner's clients. Cancel: the provider's denial. Either
     * way the browser returns to the client.
     */
    decide(
      this: void,
      scope: IdentityScope,
      input: { oauthQuery: string; accept: boolean },
      headers: Headers,
    ) {
      return serviceResult(async (): Promise<ExternalAssistantConsentResult> => {
        const target = input.accept ? await consentTarget(scope, input.oauthQuery) : undefined;
        if (!target && !(await gateway.verifySignedQuery(input.oauthQuery))) throw expired();
        // One decision per request: Back after Allow, or a second tab, must not get another code.
        if (!(await gateway.claimSignedQuery(input.oauthQuery))) throw used();
        let redirectUrl: string;
        try {
          redirectUrl = await gateway.consent({ headers, ...input });
        } catch (error) {
          if (error instanceof APIError && error.statusCode === 400) throw expired();
          throw error;
        }
        if (target)
          await publish(
            await recordExternalOAuthConsent(db, {
              userId: scope.userId,
              assistantId: target.assistant.id,
              clientId: target.clientId,
              identifier: target.identifier,
            }),
          );
        return { redirectUrl };
      });
    },
    /** The owner's Disconnect: the assistant's tokens stop at once and it must sign in again. */
    disconnect(this: void, scope: WorkspaceScope, id: string) {
      return serviceResult(async () =>
        publish(
          await disconnectExternalOAuth(db, {
            userId: scope.userId,
            organizationId: scope.organizationId,
            assistantId: id,
          }),
        ),
      );
    },
    /** Registers a new assistant's MCP URL as a resource when its provider signs in by OAuth. */
    async registerResource(assistant: ExternalAssistantConfiguration) {
      if (!joinsByOAuth(assistant.provider)) return;
      await ensureExternalOAuthResource(db, {
        assistantId: assistant.id,
        identifier: externalMcpUrl(apiURL, assistant.id),
      });
    },
  };
}

export type ExternalAssistantOAuthService = ReturnType<typeof createExternalAssistantOAuthService>;
