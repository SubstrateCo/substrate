import { eventSubscriptionLimits } from "@substrate/contracts/external-assistants";
import type { JsonValue } from "@substrate/contracts/json";

import { externalAssistantRepositories } from "../../../../packages/database/src/features/external-assistants/identity/committed";
import { disconnectExternalOAuth } from "../../../../packages/database/src/features/external-assistants/identity/oauth-connection";
import { externalAssistant } from "../../../../packages/database/src/features/external-assistants/inbox/test-support";
import {
  externalAssistants,
  externalWakeChannels,
  userAgents,
} from "../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../packages/database/src/testing/database/database";
import { allowRateLimiter } from "../shared/rate-limit/test-support";
import { serverSecretBox } from "../shared/secret-box";
import { testKeyIssuer } from "../v1/external-assistants/test-support";
import { CallbackTimeout, type PostWake } from "../v1/external-assistants/wake/challenge";
import type { WakeRequest } from "../v1/external-assistants/wake/request";
import { createSharpImageCodec } from "../v1/files/images/image";
import { memoryStorage } from "../v1/mcp/test-support";
import { createExternalMcpRoutes } from "./endpoint";
import { eventErrorCodes } from "./events";
import { createExternalMcpService } from "./service";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";

const f = setupDatabase();
const apiURL = "https://api.example.test";
const box = serverSecretBox("test-secret-with-at-least-32-characters");
const issueToAlice = testKeyIssuer(f.db);

/** How the fake callback answers the challenge. */
type Answer = "echo" | "wrong" | "error" | "timeout";

function endpoint(answer: Answer = "echo", duringChallenge?: () => Promise<void>) {
  const posted: WakeRequest[] = [];
  const post: PostWake = async (request) => {
    posted.push(request);
    await duringChallenge?.();
    if (answer === "timeout") throw new CallbackTimeout();
    if (answer === "error") return { status: 500, body: "" };
    const { challenge } = z.object({ challenge: z.string() }).parse(JSON.parse(request.body));
    return {
      status: 200,
      body: JSON.stringify({ challenge: answer === "echo" ? challenge : "x" }),
    };
  };
  const service = createExternalMcpService({
    db: f.db,
    publish: async (committed) => committed.result,
    storage: memoryStorage(),
    images: createSharpImageCodec(),
    apiURL,
    // A token is good for alice when it says so: the gateway's own checks have their own tests.
    oauth: {
      verifyAccessToken: async (token) =>
        token === "alice-token"
          ? { refused: undefined, userId: "alice", issuedAt: new Date() }
          : { refused: "invalid_token" },
    },
    events: {
      box,
      post,
      isPublic: async (url) => !new URL(url).hostname.endsWith(".internal"),
    },
  });
  return {
    app: new Hono().route("/mcp", createExternalMcpRoutes(service, allowRateLimiter)),
    posted,
  };
}

async function issueKey(assistantId: string) {
  const created = await issueToAlice({ userId: "alice", assistantId });
  const bound = await externalAssistantRepositories(f.db)("alice", f.orgA).bindKey(
    assistantId,
    created,
  );
  return bound.result.key;
}

/** Alice's ChatGPT assistant, connected by OAuth, with a key too for the key-caller paths. */
async function dots(name = "Dots") {
  const assistant = await externalAssistant(f, "alice", name);
  await f.db
    .update(userAgents)
    .set({ provider: "openai_dots" })
    .where(eq(userAgents.id, assistant.id));
  await f.db
    .update(externalAssistants)
    .set({ oauthConnectedAt: new Date(Date.now() - 60_000) })
    .where(eq(externalAssistants.userAgentId, assistant.id));
  const key = await issueKey(assistant.id);
  return { id: assistant.id, key, path: `/mcp/a/${assistant.id}` };
}

type App = ReturnType<typeof endpoint>["app"];
const rpcAnswer = z.object({
  result: z.record(z.string(), z.unknown()).optional(),
  error: z
    .object({ code: z.number(), message: z.string(), data: z.unknown().optional() })
    .optional(),
});

async function rpc(
  app: App,
  credential: string,
  path: string,
  method: string,
  params: Record<string, JsonValue> = {},
) {
  const response = await app.request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${credential}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: response.status, ...rpcAnswer.parse(await response.json()) };
}

const secret = () => `whsec_${randomBytes(32).toString("base64")}`;
const hook = (n = 1) => `https://chatgpt.example/hooks/${n}`;
const subscribeParams = (
  url = hook(),
  signing = secret(),
  extra: Record<string, JsonValue> = {},
) => ({
  name: "assistant.wake",
  arguments: {},
  delivery: { mode: "webhook", url, secret: signing },
  cursor: null,
  ...extra,
});

const channels = (assistantId: string) =>
  f.db
    .select()
    .from(externalWakeChannels)
    .where(
      and(
        eq(externalWakeChannels.assistantId, assistantId),
        eq(externalWakeChannels.kind, "mcp_event"),
      ),
    );

/** Checks a Standard Webhooks signature as a receiver does, from the secret alone. */
function signedWith(signing: string, request: WakeRequest) {
  const key = Buffer.from(signing.slice("whsec_".length), "base64");
  const { "webhook-id": id, "webhook-timestamp": timestamp } = request.headers;
  const mac = createHmac("sha256", key).update(`${id}.${timestamp}.${request.body}`);
  return request.headers["webhook-signature"] === `v1,${mac.digest("base64")}`;
}

const initialize = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test", version: "1" },
};

test("initialize advertises events to a provider that subscribes, and events/list names one", async () => {
  const { app } = endpoint();
  const assistant = await dots();
  const init = await rpc(app, assistant.key, assistant.path, "initialize", initialize);
  expect(init.result?.capabilities).toEqual({ tools: {}, events: {} });
  const listed = await rpc(app, assistant.key, assistant.path, "events/list");
  expect(listed.result).toEqual({
    events: [
      expect.objectContaining({
        name: "assistant.wake",
        delivery: ["webhook"],
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        payloadSchema: expect.objectContaining({
          required: expect.arrayContaining(["itemId", "mcpUrl"]),
        }),
      }),
    ],
  });

  // A provider that wakes another way is offered no events.
  const muse = await externalAssistant(f, "alice", "Muse");
  const museKey = await issueKey(muse.id);
  const museInit = await rpc(app, museKey, `/mcp/a/${muse.id}`, "initialize", initialize);
  expect(museInit.result?.capabilities).toEqual({ tools: {} });
  const museList = await rpc(app, museKey, `/mcp/a/${muse.id}`, "events/list");
  expect(museList.error?.code).toBe(-32601);
});

test("subscribe verifies the callback with a signed challenge, then stores the secret sealed", async () => {
  const { app, posted } = endpoint();
  const assistant = await dots();
  const signing = secret();
  const before = Date.now();
  const answer = await rpc(
    app,
    assistant.key,
    assistant.path,
    "events/subscribe",
    subscribeParams(hook(), signing),
  );
  expect(answer.error).toBeUndefined();
  const result = z
    .object({
      id: z.string(),
      refreshBefore: z.string(),
      cursor: z.null(),
      truncated: z.literal(false),
    })
    .parse(answer.result);
  // The default and largest lifetime: a day.
  const granted = new Date(result.refreshBefore).getTime() - before;
  expect(granted).toBeGreaterThanOrEqual(eventSubscriptionLimits.maxTtlMs - 5_000);
  expect(granted).toBeLessThanOrEqual(eventSubscriptionLimits.maxTtlMs + 5_000);

  expect(posted).toHaveLength(1);
  const [challenge] = posted;
  expect(challenge!.url).toBe(hook());
  expect(JSON.parse(challenge!.body)).toEqual({
    type: "verification",
    challenge: expect.any(String),
  });
  expect(challenge!.headers["webhook-id"]).toMatch(/^msg_verification_/);
  expect(challenge!.headers["x-mcp-subscription-id"]).toBe(result.id);
  expect(signedWith(signing, challenge!)).toBe(true);

  const [row] = await channels(assistant.id);
  expect(row).toMatchObject({
    url: hook(),
    endedAt: null,
    expiresAt: new Date(result.refreshBefore),
  });
  expect(row!.secretCiphertext).not.toContain(signing.slice("whsec_".length));
  expect(await box.open(row!.secretCiphertext)).toBe(signing);
});

test("a renewal keeps the ID, sends no second challenge, replaces the secret and moves the expiry", async () => {
  const { app, posted } = endpoint();
  const assistant = await dots();
  const first = await rpc(
    app,
    assistant.key,
    assistant.path,
    "events/subscribe",
    subscribeParams(hook(), secret(), { ttlMs: 10 * 60_000 }),
  );
  const rotated = secret();
  const renewed = await rpc(
    app,
    assistant.key,
    assistant.path,
    "events/subscribe",
    subscribeParams(hook(), rotated, { ttlMs: 60 * 60_000 }),
  );
  expect(renewed.result?.id).toBe(first.result?.id);
  expect(new Date(String(renewed.result?.refreshBefore)).getTime()).toBeGreaterThan(
    new Date(String(first.result?.refreshBefore)).getTime() + 45 * 60_000,
  );
  expect(posted).toHaveLength(1);
  const rows = await channels(assistant.id);
  expect(rows).toHaveLength(1);
  expect(await box.open(rows[0]!.secretCiphertext)).toBe(rotated);
});

test.each([
  ["a short lifetime is raised to 5 minutes", 1_000, eventSubscriptionLimits.minTtlMs],
  ["a long one is cut to a day", 48 * 60 * 60_000, eventSubscriptionLimits.maxTtlMs],
  ["no expiry is not granted: a day", null, eventSubscriptionLimits.maxTtlMs],
] as const)("%s", async (_name, ttlMs, grantedMs) => {
  const { app } = endpoint();
  const assistant = await dots();
  const before = Date.now();
  const answer = await rpc(
    app,
    assistant.key,
    assistant.path,
    "events/subscribe",
    subscribeParams(hook(), secret(), { ttlMs }),
  );
  const granted = new Date(String(answer.result?.refreshBefore)).getTime() - before;
  expect(Math.abs(granted - grantedMs)).toBeLessThan(5_000);
});

test.each([
  [
    "a secret without the whsec_ prefix",
    subscribeParams(hook(), randomBytes(32).toString("base64")),
  ],
  ["a secret of 16 bytes", subscribeParams(hook(), `whsec_${randomBytes(16).toString("base64")}`)],
  ["an http:// callback", subscribeParams("http://chatgpt.example/hooks/1")],
  ["a private callback", subscribeParams("https://hooks.internal/1")],
  ["arguments for an event that takes none", { ...subscribeParams(), arguments: { channel: "x" } }],
] as const)("subscribe refuses %s with -32602, before any challenge", async (_name, params) => {
  const { app, posted } = endpoint();
  const assistant = await dots();
  const answer = await rpc(app, assistant.key, assistant.path, "events/subscribe", params);
  expect(answer.error?.code).toBe(-32602);
  expect(posted).toEqual([]);
  expect(await channels(assistant.id)).toEqual([]);
});

test("an unknown event and a mode other than webhook have their own errors", async () => {
  const { app } = endpoint();
  const assistant = await dots();
  const unknown = await rpc(app, assistant.key, assistant.path, "events/subscribe", {
    ...subscribeParams(),
    name: "comment.created",
  });
  expect(unknown.error).toMatchObject({ code: eventErrorCodes.notFound, data: { kind: "event" } });
  const push = await rpc(app, assistant.key, assistant.path, "events/subscribe", {
    ...subscribeParams(),
    delivery: { mode: "push", url: hook(), secret: secret() },
  });
  expect(push.error).toMatchObject({
    code: eventErrorCodes.unsupported,
    data: { feature: "deliveryMode", value: "push" },
  });
});

test.each([
  ["echoes another value", "wrong", "challenge_failed"],
  ["answers 500", "error", "http_5xx"],
  ["does not answer in time", "timeout", "timeout"],
] as const)(
  "a callback that %s fails with -32015 and stores nothing",
  async (_name, answer, reason) => {
    const { app, posted } = endpoint(answer);
    const assistant = await dots();
    const result = await rpc(
      app,
      assistant.key,
      assistant.path,
      "events/subscribe",
      subscribeParams(),
    );
    expect(result.error).toMatchObject({
      code: eventErrorCodes.callbackEndpoint,
      data: { reason },
    });
    expect(result.error?.message).not.toContain(hook());
    expect(posted).toHaveLength(1);
    expect(await channels(assistant.id)).toEqual([]);
  },
);

test("unsubscribe ends the subscription and answers {} again when there is none", async () => {
  const { app } = endpoint();
  const assistant = await dots();
  await rpc(app, assistant.key, assistant.path, "events/subscribe", subscribeParams());
  const params = {
    name: "assistant.wake",
    arguments: {},
    delivery: { mode: "webhook", url: hook() },
  };
  expect(
    (await rpc(app, assistant.key, assistant.path, "events/unsubscribe", params)).result,
  ).toEqual({});
  expect(await channels(assistant.id)).toEqual([]);
  expect(
    (await rpc(app, assistant.key, assistant.path, "events/unsubscribe", params)).result,
  ).toEqual({});
});

test("an assistant holds at most 5 subscriptions; the sixth is refused before any challenge", async () => {
  const { app, posted } = endpoint();
  const assistant = await dots();
  const max = eventSubscriptionLimits.perAssistant;
  for (let n = 0; n < max; n++)
    expect(
      (await rpc(app, assistant.key, assistant.path, "events/subscribe", subscribeParams(hook(n))))
        .error,
    ).toBeUndefined();
  const refused = await rpc(
    app,
    assistant.key,
    assistant.path,
    "events/subscribe",
    subscribeParams(hook(max)),
  );
  expect(refused.error).toMatchObject({
    code: eventErrorCodes.resourceExhausted,
    data: { limit: "subscriptions", max },
  });
  expect(posted).toHaveLength(max);
});

test("an OAuth token, a key on the assistant's URL and a key on /mcp subscribe the same assistant", async () => {
  const { app, posted } = endpoint();
  const assistant = await dots();
  const byToken = await rpc(
    app,
    "alice-token",
    assistant.path,
    "events/subscribe",
    subscribeParams(),
  );
  const byKey = await rpc(
    app,
    assistant.key,
    assistant.path,
    "events/subscribe",
    subscribeParams(),
  );
  const byLegacyPath = await rpc(app, assistant.key, "/mcp", "events/subscribe", subscribeParams());
  expect(byToken.error).toBeUndefined();
  // The principal is the assistant, so all three name one subscription.
  expect(byKey.result?.id).toBe(byToken.result?.id);
  expect(byLegacyPath.result?.id).toBe(byToken.result?.id);
  expect(posted).toHaveLength(1);
  expect(await channels(assistant.id)).toHaveLength(1);
});

test("another assistant's key cannot subscribe or unsubscribe here: the same 401 as any bad key", async () => {
  const { app, posted } = endpoint();
  const assistant = await dots();
  await rpc(app, assistant.key, assistant.path, "events/subscribe", subscribeParams());
  const other = await externalAssistant(f, "alice", "Other");
  const otherKey = await issueKey(other.id);
  const unknownKey = `sbx_${"A".repeat(64)}`;
  const unsubscribe = {
    name: "assistant.wake",
    arguments: {},
    delivery: { mode: "webhook", url: hook() },
  };
  for (const [method, params] of [
    ["events/subscribe", subscribeParams(hook(2))],
    ["events/unsubscribe", unsubscribe],
  ] as const) {
    const wrong = await rpc(app, otherKey, assistant.path, method, params);
    const unknown = await rpc(app, unknownKey, assistant.path, method, params);
    expect(wrong.status).toBe(401);
    expect(wrong).toEqual(unknown);
  }
  expect(posted).toHaveLength(1);
  expect(await channels(assistant.id)).toMatchObject([{ url: hook(), endedAt: null }]);
});

test("a credential revoked during the challenge cannot create a callback", async () => {
  const assistant = await dots();
  for (const credential of [assistant.key, "alice-token"]) {
    const { app, posted } = endpoint("echo", async () => {
      if (credential === assistant.key) await issueKey(assistant.id);
      else
        await disconnectExternalOAuth(f.db, {
          assistantId: assistant.id,
          organizationId: f.orgA,
          userId: "alice",
        });
    });
    const result = await rpc(
      app,
      credential,
      assistant.path,
      "events/subscribe",
      subscribeParams(),
    );
    expect(posted).toHaveLength(1);
    expect(result.error).toBeDefined();
    expect(await channels(assistant.id)).toEqual([]);
  }
});

test("replacing the key or disconnecting ends the subscriptions it made", async () => {
  const { app } = endpoint();
  const replaced = await dots();
  await rpc(app, replaced.key, replaced.path, "events/subscribe", subscribeParams());
  await issueKey(replaced.id);
  expect(await channels(replaced.id)).toMatchObject([{ endedReason: "revoked" }]);

  const disconnected = await dots("Disconnected Dots");
  await rpc(app, "alice-token", disconnected.path, "events/subscribe", subscribeParams());
  await disconnectExternalOAuth(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    assistantId: disconnected.id,
  });
  expect(await channels(disconnected.id)).toMatchObject([{ endedReason: "revoked" }]);
  // The disconnected token is refused before any method runs.
  const after = await rpc(
    app,
    "alice-token",
    disconnected.path,
    "events/subscribe",
    subscribeParams(),
  );
  expect(after.status).toBe(401);
});
