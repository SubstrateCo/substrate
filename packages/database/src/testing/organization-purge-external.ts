import { createExternalAssistantRepository } from "../features/external-assistants/identity/repository";
import type { setupDatabase } from "./database/database";
import { sql } from "drizzle-orm";

/** External connection records that do not all cascade from the organization. */
export async function fillExternalConnections(f: ReturnType<typeof setupDatabase>) {
  const assistant = await createExternalAssistantRepository(f.db, "alice", f.orgA).create({
    name: "Connected assistant",
    provider: "openai_dots",
  });
  const id = assistant.id;
  const resource = `https://api.example.test/mcp/a/${id}`;
  const keyId = `purge-key-${id}`;
  const clientId = "purge-shared-client";
  const channelId = crypto.randomUUID();
  const itemId = crypto.randomUUID();
  const refreshId = crypto.randomUUID();
  await f.db.execute(sql`
    WITH key AS (
      INSERT INTO apikey (id, reference_id, key, metadata, created_at, updated_at)
      VALUES (${keyId}, 'alice', ${keyId}, ${JSON.stringify({ assistantId: id })}, now(), now())
    ), client AS (
      INSERT INTO oauth_client (id, client_id, redirect_uris)
      VALUES ('purge-shared-client-row', ${clientId}, '{}')
      ON CONFLICT DO NOTHING
    ), resource AS (
      INSERT INTO oauth_resource (id, identifier, name, metadata)
      VALUES (${crypto.randomUUID()}, ${resource}, ${resource},
        ${JSON.stringify({ assistantId: id })}::jsonb)
    ), consent AS (
      INSERT INTO oauth_consent (id, client_id, user_id, resources, scopes)
      VALUES (${crypto.randomUUID()}, ${clientId}, 'alice', ARRAY[${resource}], ARRAY['mcp'])
    ), refresh AS (
      INSERT INTO oauth_refresh_token (id, token, client_id, user_id, resources, scopes)
      VALUES (${refreshId}, ${crypto.randomUUID()}, ${clientId}, 'alice',
        ARRAY[${resource}], ARRAY['mcp'])
    ), access AS (
      INSERT INTO oauth_access_token (id, token, client_id, user_id, refresh_id, resources, scopes)
      VALUES (${crypto.randomUUID()}, ${crypto.randomUUID()}, ${clientId}, 'alice', ${refreshId},
        ARRAY[${resource}], ARRAY['mcp'])
    ), item AS (
      INSERT INTO external_inbox_items (id, organization_id, assistant_id, reason, source_ref, dedupe_key)
      VALUES (${itemId}, ${f.orgA}, ${id}, 'owner_message', '{}', 'purge-item')
    ), signal AS (
      INSERT INTO external_signal_urls (assistant_id, token_hash)
      VALUES (${id}, ${crypto.randomUUID()})
    ), channel AS (
      INSERT INTO external_wake_channels (id, assistant_id, kind, url, secret_ciphertext)
      VALUES (${channelId}, ${id}, 'webhook', 'https://example.test/wake', 'sealed')
    ), delivery AS (
      INSERT INTO external_wake_deliveries (channel_id, item_id)
      VALUES (${channelId}, ${itemId})
    )
    UPDATE external_assistants SET api_key_id = ${keyId}, oauth_connected_at = now()
    WHERE user_agent_id = ${id}`);
  await f.db.execute(sql`
    INSERT INTO oauth_client_resource (id, client_id, resource_id)
    VALUES (${crypto.randomUUID()}, ${clientId}, ${resource})`);
}
