import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type {
  ExternalToolName,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";

import { agentSubscriptions, entityActivity, externalInboxItems } from "../../../schema";
import type { setupDatabase } from "../../../testing/database/database";
import { executeExternalTool, type ExternalToolArguments } from "../execution/execution";
import { externalAssistant } from "../inbox/test-support";
import { and, asc, eq, inArray, ne } from "drizzle-orm";

type Fixture = ReturnType<typeof setupDatabase>;
type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

/** Calls a tool as the assistant, in its own transaction. */
export async function callAs<T>(
  f: Fixture,
  assistant: Assistant,
  name: ExternalToolName | ServerToolName,
  input: ExternalToolArguments,
) {
  // Single-watch fixture calls use the same batch API as multi-watch calls.
  const single =
    (name === "create_subscriptions" && !("records" in input)) ||
    (name === "update_subscriptions" && !("updates" in input)) ||
    (name === "delete_subscriptions" && !("recordIds" in input));
  const { requestId, subscriptionId, ...changes } = input;
  let args = input;
  if (single) {
    if (name === "create_subscriptions") args = { requestId: requestId!, records: [changes] };
    else if (name === "update_subscriptions")
      args = { requestId: requestId!, updates: [{ recordId: subscriptionId!, changes }] };
    else args = { requestId: requestId!, recordIds: [subscriptionId!] };
  }
  // SAFETY: each caller names the tool whose output it reads.
  const result = (
    await executeExternalTool(
      f.db,
      assistant.identity,
      { name, input: args },
      { serverUrl: "https://api.example.test" },
    )
  ).result;
  // SAFETY: a single-watch fixture call supplies exactly one batch item.
  return (single && Array.isArray(result.records) ? result.records[0] : result) as T;
}

/** Alice's assistant, her project with a task, and helpers to subscribe and read its items. */
export async function subscribedAssistant(f: Fixture) {
  const assistant = await externalAssistant(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const subscribe = (input: ExternalToolArguments) =>
    callAs<ExternalToolOutput<"create_subscriptions">["records"][number]>(
      f,
      assistant,
      "create_subscriptions",
      {
        requestId: crypto.randomUUID(),
        instructions: "Tell me what changed.",
        ...input,
      },
    );
  /** The assistant's subscription items, oldest first. */
  const items = () =>
    f.db
      .select()
      .from(externalInboxItems)
      .where(
        and(
          eq(externalInboxItems.assistantId, assistant.id),
          eq(externalInboxItems.reason, "subscription"),
        ),
      )
      .orderBy(asc(externalInboxItems.id));
  const reload = async (subscriptionId: string) => {
    const [row] = await f.db
      .select()
      .from(agentSubscriptions)
      .where(eq(agentSubscriptions.id, subscriptionId));
    return row!;
  };
  const shareWithBob = () =>
    alice.permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "edit" });
  return { assistant, alice, project, task, subscribe, items, reload, shareWithBob };
}

/** The record's events by these actors, oldest first, without its creation. */
export async function eventsBy(f: Fixture, entityId: string, actorEntityIds: string[]) {
  const rows = await f.db
    .select({ id: entityActivity.id })
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.entityId, entityId),
        inArray(entityActivity.actorEntityId, actorEntityIds),
        ne(entityActivity.action, "created"),
      ),
    )
    // IDs are time-ordered, so two events in one clock tick keep their insert order.
    .orderBy(asc(entityActivity.id));
  return rows.map((row) => row.id);
}
