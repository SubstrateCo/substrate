import { apikey } from "../authentication/api-keys.schema";
import { userAgents } from "./user-agents.schema";
import { pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/**
 * The connection of an external agent: how its hosted assistant authenticates and when it was last
 * seen. The agent itself, with its name, owner, organization and settings, is its `user_agents`
 * row of kind external, whose ID this row shares.
 */
export const externalAssistants = pgTable(
  "external_assistants",
  {
    userAgentId: uuid("user_agent_id")
      .primaryKey()
      .references(() => userAgents.id, { onDelete: "cascade" }),
    /** The owner's own label, to group assistants by provider account. */
    label: text("label"),
    /** The first answered inbox item: the connection works both ways. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** OAuth tokens issued before this instant are refused; null when no OAuth connection exists. */
    oauthConnectedAt: timestamp("oauth_connected_at", { withTimezone: true }),
    /**
     * The assistant's one live API key, a row of the Better Auth `apikey` table. Only the key this
     * names authenticates the assistant; a key that no assistant names is valid for nothing.
     */
    apiKeyId: text("api_key_id").references(() => apikey.id, { onDelete: "set null" }),
    /**
     * The last authenticated call with the current credential, of either kind, written at most
     * once a minute. NULL until the current key or OAuth connection is first used.
     */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  },
  (table) => [
    // One assistant per key. Authentication joins from the key to its assistant by this index.
    unique("external_assistants_api_key_unique").on(table.apiKeyId),
  ],
);
