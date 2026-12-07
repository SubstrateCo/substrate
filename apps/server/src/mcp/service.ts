import {
  authenticateExternalKey,
  executeExternalTool,
  externalAssistantFirstContactHint,
  externalAssistantSetup,
  externalReceivingTools,
  type ExternalAssistantIdentity,
  type ExternalToolArguments,
} from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../shared/committed";
import type { ObjectStorage } from "../storage/types";
import { storageFileReader } from "../v1/files/agent-file-reader";
import type { ImageCodec } from "../v1/files/images/codec";
import { validateWorkspaceToolCall } from "../v1/mcp/validation";

/** The database side of the external assistants' MCP endpoint. */
export function createExternalMcpService({
  db,
  publish,
  storage,
  images,
  apiURL,
}: {
  db: Database;
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
  /** The server's public base URL, which signal URLs start with. */
  apiURL: string;
}) {
  // Read tools get file content as agent calls do. Uploads are not offered.
  const reader = storageFileReader(storage, images);
  return {
    /**
     * The assistant a key names while it is live, in one query. The first call with a key tells
     * the owner's clients, so the settings show the connection without a poll.
     */
    async authenticate(key: string) {
      const assistant = await authenticateExternalKey(db, key);
      if (assistant?.firstContact)
        await publish(externalAssistantFirstContactHint(assistant.userId));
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
    ) {
      return publish(
        await executeExternalTool(
          db,
          assistant,
          { name, input },
          {
            serverUrl: apiURL,
            reader,
            validateInput: validateWorkspaceToolCall,
            receiving: externalReceivingTools(assistant, { signalBaseUrl: apiURL }),
          },
        ),
      );
    },
  };
}

export type ExternalMcpService = ReturnType<typeof createExternalMcpService>;
