import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import {
  oauthClient,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
} from "../../../core/authentication/oauth.schema";
import { setupDatabase } from "../../../testing/database/database";
import { externalReceivingTools, readSignal } from "../receiving/receiving";
import {
  authenticateExternalOAuth,
  disconnectExternalOAuth,
  ensureExternalOAuthResource,
  recordExternalOAuthConsent,
} from "./oauth-connection";
import { expectAuthenticationBudget, assistantSettings } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const base = "https://api.example.test/mcp/a/";
const clientId = "https://chatgpt.example.com/oauth/client.json";

async function dots(
  userId = "alice",
  provider: "openai_dots" | "muse" = "openai_dots",
  name: string = provider,
) {
  await f.verifyEmails();
  const created = await assistantSettings(f.db, userId, f.orgA).create({
    provider,
    name,
  });
  const identifier = `${base}${created.id}`;
  await ensureExternalOAuthResource(f.db, { assistantId: created.id, identifier });
  return { id: created.id, identifier };
}

async function client() {
  await f.db
    .insert(oauthClient)
    .values({ id: crypto.randomUUID(), clientId, redirectUris: [] })
    .onConflictDoNothing();
}

const connectedAt = async (id: string) =>
  (
    await f.db
      .select({ at: externalAssistants.oauthConnectedAt })
      .from(externalAssistants)
      .where(eq(externalAssistants.userAgentId, id))
  )[0]?.at ?? null;

test("a resource is registered once, and only for a live assistant of an OAuth provider", async () => {
  const assistant = await dots();
  const again = { assistantId: assistant.id, identifier: assistant.identifier };
  expect(await ensureExternalOAuthResource(f.db, again)).toBe(false);
  // A key provider's assistant gets no resource.
  await dots("alice", "muse");
  expect(await f.db.select({ identifier: oauthResource.identifier }).from(oauthResource)).toEqual([
    { identifier: assistant.identifier },
  ]);
});

test("a token is accepted only from the consent instant on, for the owner, while the assistant is on", async () => {
  const assistant = await dots();
  await client();
  const token = (userId: string, issuedAt: Date) =>
    authenticateExternalOAuth(f.db, { assistantId: assistant.id, userId, issuedAt });
  expect(await token("alice", new Date())).toBeNull();
  await recordExternalOAuthConsent(f.db, {
    userId: "alice",
    assistantId: assistant.id,
    clientId,
    identifier: assistant.identifier,
  });
  const at = (await connectedAt(assistant.id))!;
  expect(at.getMilliseconds()).toBe(0);
  expect(await token("alice", at)).toMatchObject({ assistantId: assistant.id, userId: "alice" });
  expect(await token("alice", new Date(at.getTime() - 1000))).toBeNull();
  expect(await token("bob", at)).toBeNull();
  // The client is linked to the resource for the record.
  expect(await f.db.select().from(oauthClientResource)).toMatchObject([
    { clientId, resourceId: assistant.identifier },
  ]);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, assistant.id));
  expect(await token("alice", at)).toBeNull();
});

test("a token costs what a key costs, and a new connection is not seen until its first call", async () => {
  const assistant = await dots();
  await client();
  const input = {
    userId: "alice",
    assistantId: assistant.id,
    clientId,
    identifier: assistant.identifier,
  };
  await recordExternalOAuthConsent(f.db, input);
  const issuedAt = (await connectedAt(assistant.id))!;
  const token = { assistantId: assistant.id, userId: "alice", issuedAt };
  await expectAuthenticationBudget(f.db, assistant.id, (db) =>
    authenticateExternalOAuth(db, token),
  );
  const lastSeen = async () =>
    (
      await f.db
        .select({ at: externalAssistants.lastSeenAt })
        .from(externalAssistants)
        .where(eq(externalAssistants.userAgentId, assistant.id))
    )[0]!.at;
  // Asking again while connected keeps the connection, and so its last seen.
  await recordExternalOAuthConsent(f.db, input);
  expect(await lastSeen()).toBeInstanceOf(Date);
  // Disconnecting, and a new consent after it, start a connection that is not seen yet.
  await disconnectExternalOAuth(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    assistantId: assistant.id,
  });
  expect(await lastSeen()).toBeNull();
  await f.db
    .update(externalAssistants)
    .set({ lastSeenAt: new Date() })
    .where(eq(externalAssistants.userAgentId, assistant.id));
  await recordExternalOAuthConsent(f.db, input);
  expect(await lastSeen()).toBeNull();
});

test("a second consent keeps the standing connection's instant", async () => {
  const assistant = await dots();
  await client();
  const input = {
    userId: "alice",
    assistantId: assistant.id,
    clientId,
    identifier: assistant.identifier,
  };
  await recordExternalOAuthConsent(f.db, input);
  const first = await connectedAt(assistant.id);
  await recordExternalOAuthConsent(f.db, input);
  expect(await connectedAt(assistant.id)).toEqual(first);
});

test("only the owner's live OAuth assistant can be consented to", async () => {
  const assistant = await dots();
  const muse = await dots("alice", "muse");
  await client();
  for (const input of [
    { userId: "bob", assistantId: assistant.id },
    { userId: "alice", assistantId: muse.id },
  ])
    expect(
      recordExternalOAuthConsent(f.db, { ...input, clientId, identifier: assistant.identifier }),
    ).rejects.toThrow();
});

test("disconnect refuses tokens and ends this assistant's grants, but not another's", async () => {
  const assistant = await dots();
  const other = await dots("alice", "openai_dots", "Other Dots");
  await client();
  await recordExternalOAuthConsent(f.db, {
    userId: "alice",
    assistantId: assistant.id,
    clientId,
    identifier: assistant.identifier,
  });
  const refresh = (id: string, resources: string[]) => ({
    id,
    token: `hash-${id}`,
    clientId,
    userId: "alice",
    resources,
    scopes: ["mcp"],
  });
  await f.db
    .insert(oauthRefreshToken)
    .values([refresh("this", [assistant.identifier]), refresh("other", [other.identifier])]);
  await f.db.insert(oauthConsent).values([
    {
      id: "only-this",
      clientId,
      userId: "alice",
      resources: [assistant.identifier],
      scopes: ["mcp"],
    },
    {
      id: "both",
      clientId,
      userId: "alice",
      resources: [assistant.identifier, other.identifier],
      scopes: ["mcp"],
    },
  ]);
  const identity = await authenticateExternalOAuth(f.db, {
    userId: "alice",
    assistantId: assistant.id,
    issuedAt: new Date(),
  });
  const receiving = externalReceivingTools(identity!, { signalBaseUrl: new URL(base).origin });
  const { signalUrl } = await receiving.configure(f.db, { signalUrl: true });
  const token = signalUrl!.split("/").at(-1)!;
  expect((await readSignal(f.db, token, null)).status).toBe(200);
  const committed = await disconnectExternalOAuth(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    assistantId: assistant.id,
  });
  expect(committed.hints).toEqual([{ audience: ["user", "alice"], domain: "agents" }]);
  expect(await connectedAt(assistant.id)).toBeNull();
  expect(await readSignal(f.db, token, null)).toMatchObject({
    status: 410,
    reason: "credential_replaced",
  });
  expect(await f.db.select({ id: oauthRefreshToken.id }).from(oauthRefreshToken)).toEqual([
    { id: "other" },
  ]);
  expect(
    await f.db
      .select({ id: oauthConsent.id, resources: oauthConsent.resources })
      .from(oauthConsent),
  ).toEqual([{ id: "both", resources: [other.identifier] }]);
  // The resource stays, so the client can ask the owner again.
  expect(
    await f.db
      .select()
      .from(oauthResource)
      .where(eq(oauthResource.identifier, assistant.identifier)),
  ).toHaveLength(1);
});

test("removing the assistant deletes its resource, links and grants", async () => {
  const assistant = await dots();
  await client();
  await recordExternalOAuthConsent(f.db, {
    userId: "alice",
    assistantId: assistant.id,
    clientId,
    identifier: assistant.identifier,
  });
  await assistantSettings(f.db, "alice", f.orgA).remove(assistant.id);
  expect(await f.db.select().from(oauthResource)).toEqual([]);
  expect(await f.db.select().from(oauthClientResource)).toEqual([]);
});
