import type { McpOutput } from "@substrate/contracts/agent-tools/tools";
import { coreAppIds } from "@substrate/contracts/apps";
import {
  EXTERNAL_GUIDANCE_VERSION,
  externalRulesSkillName,
} from "@substrate/contracts/external-assistants/guidance";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../errors";
import {
  entities,
  externalAssistants,
  idempotentRequests,
  member,
  messagingMessages,
  notificationPreferences,
  organizationApps,
  tasks,
} from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { externalInboxItems } from "../inbox/inbox.schema";
import { assistantDm, externalAssistant } from "../inbox/test-support";
import type { ReceivingTools } from "./direct";
import {
  executeExternalTool,
  type ExternalToolArguments,
  type ExternalToolResult,
} from "./execution";
import { expect, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";

const f = setupDatabase();

type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

async function call<T = ExternalToolResult>(
  assistant: Assistant | Assistant["identity"],
  name: string,
  input: ExternalToolArguments,
  receiving?: ReceivingTools,
) {
  const identity = "identity" in assistant ? assistant.identity : assistant;
  // SAFETY: each test names the tool whose output it reads.
  return (await executeExternalTool(f.db, identity, { name, input }, { serverUrl, receiving }))
    .result as T;
}

const serverUrl = "https://api.example.test/";

test("a server write runs as the assistant's actor with its owner's access, once per requestId", async () => {
  const assistant = await externalAssistant(f);
  const project = await f.forActor(f.bob).projects.create({ name: "Bob's" });
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Follow up" };
  expect(await rejection(call(assistant, "create_task", input))).toBeInstanceOf(AccessDeniedError);
  await f.forActor(f.bob).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const created = await call<McpOutput<"create_task">>(assistant, "create_task", input);
  const [entity] = await f.db.select().from(entities).where(eq(entities.entityId, created.id));
  expect(entity).toMatchObject({ createdByActorEntityId: assistant.actorId, originTurnId: null });
  expect(await call(assistant, "create_task", input)).toEqual(created);
  expect(await f.db.select({ id: tasks.entityId }).from(tasks)).toEqual([{ id: created.id }]);
  expect(
    await f.db
      .select({ actor: idempotentRequests.actorEntityId, operation: idempotentRequests.operation })
      .from(idempotentRequests),
  ).toEqual([{ actor: assistant.actorId, operation: "create_task" }]);
});

test("a retried reply returns the stored message and posts nothing new", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  const root = await f.messaging("alice").sendMessage(dm.id, "Draft the notes");
  const input = {
    requestId: crypto.randomUUID(),
    to: { conversationId: dm.id, threadId: root.id },
    body: "Here they are",
  };
  const posted = await call<ExternalToolOutput<"reply">>(assistant, "reply", input);
  expect(await call(assistant, "reply", input)).toEqual(posted);
  const replies = await f.db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .where(eq(messagingMessages.authorActorEntityId, assistant.actorId));
  expect(replies).toEqual([{ id: posted.messageId }]);
});

test("the first answered item tells the owner's clients once, so the setup checklist updates", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  const messaging = f.messaging("alice");
  await messaging.sendMessage(dm.id, "First");
  await messaging.sendMessage(dm.id, "Second");
  const items = await f.db
    .select({ id: externalInboxItems.id })
    .from(externalInboxItems)
    .where(eq(externalInboxItems.assistantId, assistant.id))
    .orderBy(asc(externalInboxItems.id));
  const answer = async (itemId: string) => {
    const committed = await executeExternalTool(
      f.db,
      assistant.identity,
      { name: "reply", input: { requestId: crypto.randomUUID(), itemId, body: "Done" } },
      { serverUrl },
    );
    const settings = { audience: realtimeKeys.user("alice"), domain: "agents" };
    return committed.hints.filter((hint) => Bun.deepEquals(hint, settings));
  };
  expect(await answer(items[0]!.id)).toHaveLength(1);
  // The assistant is already verified: a later reply changes nothing the owner's settings show.
  expect(await answer(items[1]!.id)).toHaveLength(0);
});

test("tools the external policy denies are refused before they write", async () => {
  const assistant = await externalAssistant(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await call<McpOutput<"create_task">>(assistant, "create_task", {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Keep me",
  });
  const denied = {
    share_record: {
      requestId: crypto.randomUUID(),
      recordId: project.entityId,
      actorId: f.bob,
      level: "edit",
    },
    move_messages: { requestId: crypto.randomUUID(), messageIds: [task.id], to: "top_level" },
    create_routine: {},
    upload_file: {},
  };
  for (const [name, input] of Object.entries(denied)) {
    const error = await rejection(call(assistant, name, input));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toBe(
      `${name} is not available to external assistants. Ask your owner to do this step in Substrate.`,
    );
  }
  const [kept] = await f.db.select().from(entities).where(eq(entities.entityId, task.id));
  expect(kept!.deletedAt).toBeNull();
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(1);
});

test("a tool of an app that is off for the organization or for the assistant is refused", async () => {
  const assistant = await externalAssistant(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Task" };
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "crm")));
  expect(await rejection(call(assistant, "list_crm_records", {}))).toBeInstanceOf(AppDisabledError);
  // The app check comes first: invalid input to a disabled app's tool still reports the app.
  expect(await rejection(call(assistant, "list_crm_records", { kind: 42 }))).toBeInstanceOf(
    AppDisabledError,
  );
  // Tasks stay on for the organization; only the assistant goes without them.
  const withoutTasks = { ...assistant.identity, disabledApps: ["tasks" as const] };
  await f.db
    .update(externalAssistants)
    .set({ disabledApps: ["tasks"] })
    .where(eq(externalAssistants.id, assistant.id));
  for (const attempt of [input, { title: 42 }])
    expect(await rejection(call(withoutTasks, "create_task", attempt))).toBeInstanceOf(
      AppDisabledError,
    );
  expect(await f.db.select().from(tasks)).toEqual([]);
  const overview = await call<ExternalToolOutput<"get_overview">>(withoutTasks, "get_overview", {});
  expect(overview.enabledApps).toEqual([...coreAppIds]);
});

test("an assistant whose owner left the workspace is refused", async () => {
  const assistant = await externalAssistant(f);
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await rejection(call(assistant, "get_overview", {}))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call(assistant, "list_projects", {}))).toBeInstanceOf(AccessDeniedError);
});

test("get_overview names the assistant, its owner, the workspace, apps, guidance and time", async () => {
  const assistant = await externalAssistant(f);
  const overview = await call<ExternalToolOutput<"get_overview">>(assistant, "get_overview", {});
  expect(overview).toEqual({
    assistant: {
      id: assistant.id,
      name: "Muse",
      provider: "muse",
      actorId: assistant.actorId,
      // From the server's configured base URL, joined with one slash.
      mcpUrl: `https://api.example.test/mcp/a/${assistant.id}`,
    },
    owner: { actorId: f.alice, name: "Alice" },
    organization: { id: f.orgA, name: "A" },
    enabledApps: [...coreAppIds, "tasks", "crm"],
    guidanceVersion: EXTERNAL_GUIDANCE_VERSION,
    receiving: { signalUrl: "missing" },
    time: { utc: expect.any(String), ownerTimezone: null },
  });
  await f.db.insert(notificationPreferences).values({ userId: "alice", timeZone: "Europe/Berlin" });
  const receiving: ReceivingTools = {
    status: async () => "active",
    configure: () => Promise.reject(new Error("Not called")),
  };
  expect(
    await call<ExternalToolOutput<"get_overview">>(assistant, "get_overview", {}, receiving),
  ).toMatchObject({ receiving: { signalUrl: "active" }, time: { ownerTimezone: "Europe/Berlin" } });
});

test("without signal URLs, configure_receiving tells the assistant to poll", async () => {
  const assistant = await externalAssistant(f);
  expect(await call(assistant, "configure_receiving", {})).toEqual({
    signalUrl: null,
    signalUrlStatus: "missing",
    pollAfterSeconds: 60,
    nextStep: null,
  });
  expect(
    await call<ExternalToolOutput<"configure_receiving">>(assistant, "configure_receiving", {
      signalUrl: true,
    }),
  ).toMatchObject({ signalUrl: null, nextStep: expect.stringContaining("get_inbox") });
});

test("get_skill returns a skill and names the valid skills for an unknown one", async () => {
  const assistant = await externalAssistant(f);
  const rules = await call<ExternalToolOutput<"get_skill">>(assistant, "get_skill", {
    name: externalRulesSkillName,
  });
  expect(rules).toMatchObject({ name: "substrate-rules", version: EXTERNAL_GUIDANCE_VERSION });
  expect(rules.content.length).toBeGreaterThan(0);
  const error = await rejection(call(assistant, "get_skill", { name: "missing-skill" }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("substrate-rules");
});

test("an unknown tool name points the assistant to search", async () => {
  const assistant = await externalAssistant(f);
  const error = await rejection(call(assistant, "make_coffee", {}));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("search");
});
