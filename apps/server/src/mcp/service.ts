import {
  externalMcpResourceMetadataUrl,
  externalMcpUrl,
} from "@substrate/contracts/external-assistants";
import {
  authenticateExternalKey,
  authenticateExternalOAuth,
  executeExternalTool,
  externalAssistantFirstContactHint,
  externalAssistantSetup,
  externalReceivingTools,
  type AuthenticatedExternalAssistant,
  type ExternalAssistantIdentity,
  type ExternalToolArguments,
} from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import type { AccessTokenRefusal, ExternalOAuthGateway } from "../auth/external-oauth";
import type { CommittedPublisher } from "../shared/committed";
import type { SecretBox } from "../shared/secret-box";
import type { ObjectStorage } from "../storage/types";
import type { PostWake } from "../v1/external-assistants/wake/challenge";
import { storageFileReader } from "../v1/files/agent-file-reader";
import type { ImageCodec } from "../v1/files/images/codec";
import { validateWorkspaceToolCall } from "../v1/mcp/validation";
import { createEventSubscriptions } from "./event-subscriptions";
import { externalFileStorage, storeExternalUpload } from "./files";

/** The database side of the external assistants' MCP endpoint. */
export function createExternalMcpService({
  db,
  publish,
  storage,
  images,
  apiURL,
  oauth,
  events,
}: {
  db: Database;
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
  /** The server's public base URL, which signal URLs start with. */
  apiURL: string;
  /** Verifies OAuth access tokens. Without it, only keys authenticate. */
  oauth?: Pick<ExternalOAuthGateway, "verifyAccessToken">;
  /**
   * MCP event subscriptions: the box seals their secrets, and post sends the callback
   * challenge. Without it, no assistant is offered events.
   */
  events?: { box: SecretBox; post: PostWake; isPublic?: (url: string) => Promise<boolean> };
}) {
  // Read tools get file content as agent calls do. Uploads go to object storage, not here.
  const reader = storageFileReader(storage, images);
  const files = externalFileStorage(storage);
  /** The settings show "connected" without a poll after a credential's first call. */
  async function announceFirstContact(assistant: AuthenticatedExternalAssistant) {
    if (assistant.firstContact) await publish(externalAssistantFirstContactHint(assistant.userId));
  }
  return {
    /** The assistant's MCP event subscriptions (vents/subscribe). */
    events: events && createEventSubscriptions({ db, publish, ...events }),
    /**
     * The assistant an OAuth access token names on the assistant's own URL: the token is checked
     * in memory against the provider's keys, with the assistant's MCP URL as its audience, then
     * one read resolves the live assistant (`authenticateExternalOAuth`). The first call of a new
     * connection tells the owner's clients, as a key's first call does.
     */
    async authenticateToken(
      token: string,
      assistantId: string,
    ): Promise<
      { refused: undefined; assistant: ExternalAssistantIdentity } | { refused: AccessTokenRefusal }
    > {
      if (!oauth) return { refused: "invalid_token" };
      const verified = await oauth.verifyAccessToken(token, externalMcpUrl(apiURL, assistantId));
      if (verified.refused) return verified;
      const assistant = await authenticateExternalOAuth(db, {
        assistantId,
        userId: verified.userId,
        issuedAt: verified.issuedAt,
      });
      if (!assistant) return { refused: "invalid_token" };
      await announceFirstContact(assistant);
      return { refused: undefined, assistant };
    },
    /** Where a client finds how to get a token for the assistant (RFC 9728). */
    resourceMetadataUrl: (assistantId: string) =>
      externalMcpResourceMetadataUrl(apiURL, assistantId),
    /**
     * The assistant a key names while it is live, in one query. On an assistant's own URL the
     * path's assistant is part of that query, so another assistant's key finds nothing and marks
     * nothing seen. The first call with a key tells the owner's clients.
     */
    async authenticate(key: string, pathAssistantId?: string) {
      const assistant = await authenticateExternalKey(db, key, pathAssistantId);
      if (assistant) await announceFirstContact(assistant);
      return assistant;
    },
    /** Names, apps and instructions for initialize, tools/list and search, in one query. */
    setup: (assistant: ExternalAssistantIdentity) => externalAssistantSetup(db, assistant),
    /**
     * Runs one tool call in one transaction and publishes its hints after commit. Server tool
     * input gets the same server-side checks as agent calls, after the app check.
     */
    async execute(
      assistant: ExternalAssistantIdentity,
      name: string,
      input: ExternalToolArguments,
      /** The inbox item the call works on, from the assistants' execute. */
      itemId?: string,
    ) {
      // Object storage I/O stays outside the call's transaction.
      const completed =
        name === "complete_upload"
          ? await storeExternalUpload({ db, storage, images }, assistant, input)
          : undefined;
      return publish(
        await executeExternalTool(
          db,
          assistant,
          { name, input, itemId },
          {
            serverUrl: apiURL,
            reader,
            files: { ...files, completed },
            validateInput: validateWorkspaceToolCall,
            receiving: externalReceivingTools(assistant, { signalBaseUrl: apiURL }),
          },
        ),
      );
    },
  };
}

export type ExternalMcpService = ReturnType<typeof createExternalMcpService>;
