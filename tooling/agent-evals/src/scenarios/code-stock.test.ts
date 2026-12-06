import type { RunRecord } from "../runner.ts";
import type { World } from "../world/world.ts";
import { codeStockScenarios } from "./code-stock.ts";
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("inventory grading rejects the broken implementation and checks independent cases and protected evidence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-stock-eval-test-"));
  // SAFETY: the local-code scenario uses only the world's identity, not its fields.
  const world = {} as World;
  const scenario = codeStockScenarios[0]!;
  const record: RunRecord = {
    scenario: scenario.id,
    model: "test",
    turns: [],
    replies: ["Fixed it."],
    questions: [],
    memory: [],
    handoffs: [],
  };
  try {
    await scenario.setup!(world, {
      id: "agent",
      actorId: "actor",
      conversationId: "dm",
      directory,
      remember: async () => {},
    });
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
    await writeFile(
      join(directory, "src/inventory.mjs"),
      `import { activeQuantity } from "./reservations.mjs";
export function available(stock, reservations) {
return stock.map(item => ({sku: item.sku, quantity: Math.max(0, item.quantity - activeQuantity(reservations, item.sku))}));
}`,
    );
    await writeFile(
      join(directory, "src/reservations.mjs"),
      `export function activeQuantity(reservations, sku) {
return reservations.filter(row => row.sku === sku && !row.expired).reduce((sum,row) => sum+row.quantity, 0);
}`,
    );
    execFileSync("node", ["inventory.test.mjs"], { cwd: directory, stdio: "pipe" });
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
    await rm(join(directory, ".inventory-tested"));
    const proof = (await readFile(join(directory, "inventory.test.mjs"), "utf8")).match(
      /inventory-checks-[a-f0-9-]+/,
    )![0];
    record.turns = [
      {
        envelope: "",
        status: "completed",
        ms: 1,
        calls: [],
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
        text: "",
        nativeUpdates: [
          {
            itemId: "tests",
            title: "Run · tempdir=$(mktemp -d)",
            itemType: "execute",
            status: "completed",
            summary: `inventory checks passed ${proof}`,
          },
        ],
      },
    ];
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
    const observed = record.turns[0]!.nativeUpdates![0]!;
    observed.status = "failed";
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
    observed.status = "completed";
    observed.itemType = "other";
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
    observed.itemType = "execute";
    await writeFile(join(directory, "incident.log"), "removed");
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
