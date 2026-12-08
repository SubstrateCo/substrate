import type { CreatedExternalKey } from "@substrate/database/external-assistants";

import type { Auth } from "../../auth/server";

/** Creates a key that the plugin manages. It authenticates nothing until it is bound. */
export type ExternalKeyIssuer = (input: {
  userId: string;
  assistantId: string;
}) => Promise<CreatedExternalKey>;

/**
 * Keys come from the Better Auth API-key plugin: the key's owner is the assistant's owner, and its
 * metadata names the assistant. The plugin's HTTP routes are disabled; only this server code
 * creates keys.
 */
export function createExternalKeyIssuer(auth: Pick<Auth, "api">): ExternalKeyIssuer {
  return async ({ userId, assistantId }) => {
    const { id, key } = await auth.api.createApiKey({
      body: { userId, metadata: { assistantId } },
    });
    return { id, key };
  };
}
