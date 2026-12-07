import { signalNextStep } from "@substrate/contracts/external-assistants";

import { externalInboxItems } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { createExternalAssistantRepository } from "../identity/repository";
import { issueTestKey } from "../identity/test-support";
import { externalAssistant } from "../inbox/test-support";
import { externalReceivingTools, readSignal } from "./receiving";
import { externalSignalUrls } from "./receiving.schema";
import { signalEtag } from "./token";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const base = "https://api.example.test";

type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

const receiving = (assistant: Assistant) =>
  externalReceivingTools(assistant.identity, { signalBaseUrl: `${base}/` });

/** Issues a signal URL and returns its token. */
async function issue(assistant: Assistant) {
  const result = await receiving(assistant).configure(f.db, { signalUrl: true });
  expect(result.signalUrl).toStartWith(`${base}/agent-signals/`);
  return result.signalUrl!.split("/").at(-1)!;
}

function addItem(assistant: Assistant) {
  return f.db.insert(externalInboxItems).values({
    organizationId: f.orgA,
    assistantId: assistant.id,
    reason: "direct_message",
    sourceRef: { messageId: crypto.randomUUID(), conversationId: crypto.randomUUID() },
    dedupeKey: `message:${crypto.randomUUID()}`,
  });
}

/** The value of a 200 answer. */
async function changed(token: string, etag?: string) {
  const read = await readSignal(f.db, token, etag);
  if (read.status !== 200) throw new Error(`Expected 200, got ${read.status}.`);
  return signalEtag(read.value);
}

const owner = () => createExternalAssistantRepository(f.db, "alice", f.orgA);

test("configure issues a URL once; status and the settings list show it as active", async () => {
  const assistant = await externalAssistant(f);
  const tools = receiving(assistant);
  expect(await tools.configure(f.db, {})).toMatchObject({
    signalUrl: null,
    signalUrlStatus: "missing",
    pollAfterSeconds: 60,
  });
  const issued = await tools.configure(f.db, { signalUrl: true });
  expect(issued).toMatchObject({ signalUrlStatus: "active", pollAfterSeconds: 900 });
  expect(issued.signalUrl).toMatch(/^https:\/\/api\.example\.test\/agent-signals\/[\w-]{43}$/);
  expect(await tools.configure(f.db, {})).toMatchObject({
    signalUrl: null,
    signalUrlStatus: "active",
    pollAfterSeconds: 900,
  });
  expect(await tools.status(f.db)).toBe("active");
  const [listed] = await owner().list();
  expect(listed!.connection.signalUrl).toBe("active");
  // Only the hash is stored.
  const stored = await f.db.select().from(externalSignalUrls);
  expect(JSON.stringify(stored)).not.toContain(issued.signalUrl!.split("/").at(-1)!);
});

test("a new URL ends the previous one, which then answers 410 url_replaced", async () => {
  const assistant = await externalAssistant(f);
  const first = await issue(assistant);
  const second = await issue(assistant);
  expect(await readSignal(f.db, first, undefined)).toEqual({
    status: 410,
    reason: "url_replaced",
    nextStep: signalNextStep("url_replaced"),
  });
  expect((await readSignal(f.db, second, undefined)).status).toBe(200);
});

test("the value changes with each new inbox item and matches If-None-Match otherwise", async () => {
  const assistant = await externalAssistant(f);
  const token = await issue(assistant);
  const empty = await changed(token);
  expect(await readSignal(f.db, token, empty)).toMatchObject({ status: 304 });
  await addItem(assistant);
  const first = await changed(token, empty);
  expect(first).not.toBe(empty);
  expect(await readSignal(f.db, token, first)).toMatchObject({ status: 304 });
  // Weak and listed tags match too.
  expect(await readSignal(f.db, token, `"other", W/${first}`)).toMatchObject({ status: 304 });
  await addItem(assistant);
  const second = await changed(token, first);
  expect(second).not.toBe(first);
  // Another assistant's work changes nothing.
  await addItem(await externalAssistant(f, "alice", "Other"));
  expect(await readSignal(f.db, token, second)).toMatchObject({ status: 304 });
});

test("while the assistant is off the value is frozen, and it resumes when it is on again", async () => {
  const assistant = await externalAssistant(f);
  const token = await issue(assistant);
  const seen = await changed(token);
  await addItem(assistant);
  await owner().update({ id: assistant.id, enabled: false });
  expect(await readSignal(f.db, token, seen)).toEqual({ status: 304, value: seen.slice(1, -1) });
  expect(await readSignal(f.db, token, '"anything"')).toEqual({ status: 304, value: "anything" });
  expect(await readSignal(f.db, token, undefined)).toMatchObject({ status: 304 });
  await owner().update({ id: assistant.id, enabled: true });
  const resumed = await changed(token, seen);
  expect(await readSignal(f.db, token, resumed)).toMatchObject({ status: 304 });
});

test("a replaced key and a removed assistant end the URL with their reason", async () => {
  const replaced = await externalAssistant(f);
  const alice = { userId: "alice", organizationId: f.orgA };
  await issueTestKey(f.db, alice, replaced.id);
  const token = await issue(replaced);
  await issueTestKey(f.db, alice, replaced.id);
  expect(await readSignal(f.db, token, undefined)).toMatchObject({
    status: 410,
    reason: "credential_replaced",
  });
  expect(await receiving(replaced).status(f.db)).toBe("ended");
  expect((await owner().list())[0]!.connection.signalUrl).toBe("ended");

  const removed = await externalAssistant(f, "alice", "Gone");
  const gone = await issue(removed);
  await owner().remove(removed.id);
  expect(await readSignal(f.db, gone, undefined)).toEqual({
    status: 410,
    reason: "assistant_removed",
    nextStep: signalNextStep("assistant_removed"),
  });
});

test("a URL that ended more than 30 days ago is unknown, and a new URL deletes it", async () => {
  const assistant = await externalAssistant(f);
  const old = await issue(assistant);
  await issue(assistant);
  await f.db
    .update(externalSignalUrls)
    .set({ endedAt: sql`now() - interval '31 days'` })
    .where(eq(externalSignalUrls.endedReason, "url_replaced"));
  expect(await readSignal(f.db, old, undefined)).toEqual({ status: 404 });
  await f.db
    .update(externalSignalUrls)
    .set({ endedAt: sql`now() - interval '31 days'`, endedReason: "url_replaced" })
    .where(eq(externalSignalUrls.assistantId, assistant.id));
  expect(await receiving(assistant).status(f.db)).toBe("missing");
  await issue(assistant);
  expect(await f.db.select().from(externalSignalUrls)).toHaveLength(1);
});

test("unknown and malformed tokens answer 404; a malformed one reads nothing", async () => {
  const recorded = recordQueries();
  expect(await readSignal(recorded.db, "short", undefined)).toEqual({ status: 404 });
  expect(await readSignal(recorded.db, `${"A".repeat(42)}!`, undefined)).toEqual({ status: 404 });
  expect(recorded.queries).toHaveLength(0);
  expect(await readSignal(recorded.db, "A".repeat(43), undefined)).toEqual({ status: 404 });
  expect(recorded.queries).toHaveLength(1);
});

test("a signal check is one read-only statement that reads one inbox index row", async () => {
  const assistant = await externalAssistant(f);
  const other = await externalAssistant(f, "alice", "Other");
  const token = await issue(assistant);
  const items = (target: Assistant, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      organizationId: f.orgA,
      assistantId: target.id,
      reason: "direct_message" as const,
      sourceRef: { messageId: crypto.randomUUID(), conversationId: crypto.randomUUID() },
      dedupeKey: `message:${index}`,
    }));
  const rows = [...items(assistant, 2_000), ...items(other, 3_000)];
  for (let start = 0; start < rows.length; start += 1_000)
    await f.db.insert(externalInboxItems).values(rows.slice(start, start + 1_000));
  await f.db.execute(sql`ANALYZE external_inbox_items`);
  const recorded = recordQueries();
  const read = await readSignal(recorded.db, token, undefined);
  expect(read.status).toBe(200);
  expect(recorded.queries).toHaveLength(1);
  expect(recorded.queries[0]).toStartWith("select");
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  const inbox = (node: { "Relation Name"?: string }) =>
    node["Relation Name"] === "external_inbox_items";
  // 5,000 items, 2,000 of this assistant: the newest is the first row of its index range.
  expect(planNodes(plan).filter((node) => inbox(node) && node["Node Type"] === "Seq Scan")).toEqual(
    [],
  );
  expect(rowsVisited(plan, inbox)).toBeLessThanOrEqual(1);
});
