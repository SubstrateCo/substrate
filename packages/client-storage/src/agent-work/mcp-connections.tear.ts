import { openTestStore } from "./test-support.ts";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { rejects } from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

type Action = { base: string; reject: boolean };
const storage = host({
  async open() {
    const fixture = await openTestStore();
    const db = new DatabaseSync(fixture.path);
    try {
      db.exec(`CREATE TRIGGER reject_attachment BEFORE INSERT ON agent_mcp_connections
        WHEN NEW.agent_id = 'blocked'
        BEGIN SELECT RAISE(ABORT, 'injected attachment failure'); END`);
    } finally {
      db.close();
    }
    return { fixture, sequence: 0, expected: new Map<string, string>() };
  },
  async act(app, { base, reject }: Action) {
    const repo = app.fixture.store.mcpConnections;
    const command = `tool-${++app.sequence}`;
    const input = { id: base, name: "Tool", transport: "stdio", command } as const;
    if (reject) {
      await rejects(
        repo.save("org", input, app.sequence, {}, { agentId: "blocked" }),
        (error) =>
          error instanceof Error &&
          error.cause instanceof Error &&
          error.cause.message.includes("injected attachment failure"),
      );
    } else {
      const { connection: saved } = await repo.save(
        "org",
        input,
        app.sequence,
        {},
        { create: true, agentId: "agent" },
      );
      assert(!app.expected.has(saved.id), "create-never-overwrites");
      app.expected.set(saved.id, command);
    }
    return null;
  },
  async observe(app) {
    const rows = await app.fixture.store.mcpConnections.list("org");
    return {
      actual: rows.map(({ connection, agentIds }) => ({
        id: connection.id,
        command: connection.transport === "stdio" ? connection.command : null,
        agentIds,
      })),
      expected: [...app.expected].map(([id, command]) => ({ id, command, agentIds: ["agent"] })),
    };
  },
  close: (app) => app.fixture.cleanup(),
});

export default test<Action, undefined, { storage: typeof storage }>({
  id: "mcp-save-and-attach",
  maxSteps: 10,
  hosts: { storage },
  choices(): Choice<Action>[] {
    return ["tool", "tool-2"].flatMap((base) =>
      [true, false].map((reject) => choice<Action>({ base, reject })),
    );
  },
  act(w, action) {
    w.hosts.storage.send(action);
  },
  check(w) {
    const { actual, expected } = w.snapshots.storage;
    expect(actual, "only-committed-attachments-change-settings").toEqual(expected);
  },
});
