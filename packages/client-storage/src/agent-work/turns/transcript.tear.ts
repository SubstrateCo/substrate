import { openTestStore, turnRun } from "../test-support.ts";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { rejects } from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

type Action = { op: "append"; slot: number } | { op: "page"; limit: number } | { op: "reject" };
type App = Awaited<ReturnType<typeof openTestStore>>;
const runs = [
  { organizationId: "org-1", turnId: "turn-1", userAgentId: "agent-1" },
  { organizationId: "org-1", turnId: "turn-2", userAgentId: "agent-1" },
  { organizationId: "org-1", turnId: "other-agent", userAgentId: "other" },
  { organizationId: "org-2", turnId: "turn-1", userAgentId: "agent-1" },
];
async function apply(app: App, action: Action) {
  const { store } = app;
  if (action.op === "append") {
    const r = runs[action.slot]!;
    await store.events.append(
      r.organizationId,
      { ...r, attempt: 1 },
      [{ kind: "text", data: { text: `${r.organizationId}:${r.userAgentId}` } }],
      1,
    );
  } else if (action.op === "reject") {
    await rejects(
      store.events.append(
        "org-1",
        { turnId: "turn-1", attempt: 1 },
        [
          { kind: "text", data: { text: "rolled back" } },
          { kind: "text", data: { text: "storage failure" } },
        ],
        1,
      ),
      (error) =>
        error instanceof Error &&
        error.cause instanceof Error &&
        error.cause.message.includes("injected transcript storage failure"),
    );
    await apply(app, { op: "append", slot: 0 });
  } else {
    const through = await store.events.cursor("org-1", "agent-1");
    const whole = await store.events.forAgent("org-1", "agent-1", { through });
    const collected = [];
    let after = "0";
    for (let i = 0; i <= whole.events.length; i++) {
      const page = await store.events.forAgent("org-1", "agent-1", {
        after,
        through,
        limit: action.limit,
      });
      if (!page.events.length) break;
      assert(Number(page.nextCursor) > Number(after), "page-cursor-progress");
      collected.push(...page.events);
      after = page.nextCursor!;
    }
    expect(collected, "pages-equal-bounded-transcript").toEqual(whole.events);
  }
  return null;
}
const transcript = host({
  async open() {
    const app = await openTestStore();
    const database = new DatabaseSync(app.path);
    try {
      database.exec(`
        CREATE TRIGGER fail_transcript_insert BEFORE INSERT ON turn_events
        WHEN json_extract(NEW.data, '$.text') = 'storage failure'
        BEGIN SELECT RAISE(ABORT, 'injected transcript storage failure'); END
      `);
    } finally {
      database.close();
    }
    for (const [slot, r] of runs.entries()) {
      await app.store.turnRuns.begin(
        r.organizationId,
        turnRun({ turnId: r.turnId, userAgentId: r.userAgentId, sessionId: r.turnId }),
        0,
      );
      await apply(app, { op: "append", slot });
    }
    return app;
  },
  act: apply,
  async observe(app: App) {
    const scopes = [];
    for (const r of runs) {
      const page = await app.store.events.forAgent(r.organizationId, r.userAgentId);
      const cursor = await app.store.events.cursor(r.organizationId, r.userAgentId);
      const events = await app.store.events.list(r.organizationId, r.turnId);
      const attempts = await app.store.turnRuns.forTurn(r.organizationId, r.turnId);
      scopes.push({ r, page, cursor, events, count: attempts[0]!.eventCount });
    }
    return { scopes };
  },
  close: (app: App) => app.cleanup(),
});
export default test<Action, undefined, { transcript: typeof transcript }>({
  id: "transcript-pagination",
  maxSteps: 10,
  concurrency: 2,
  hosts: { transcript },
  choices(): Choice<Action>[] {
    return [
      ...runs.map((_, slot) => choice<Action>({ op: "append", slot })),
      choice<Action>({ op: "page", limit: 1 }, 3),
      choice<Action>({ op: "page", limit: 2 }),
      choice<Action>({ op: "reject" }),
    ];
  },
  act(w, action) {
    w.hosts.transcript.send(action);
  },
  check(w) {
    for (const { r, page, cursor, events, count } of w.snapshots.transcript.scopes) {
      assert(cursor === (page.events.at(-1)?.cursor ?? "0"), "cursor-matches-transcript");
      assert(
        events.every((e, i) => e.seq === i + 1),
        "gapless-after-rollback",
      );
      assert(events.length === count, "event-count-matches-transcript");
      assert(
        page.events.every(
          (e) => e.kind === "text" && e.data.text === `${r.organizationId}:${r.userAgentId}`,
        ),
        "agent-isolation",
      );
    }
  },
});
