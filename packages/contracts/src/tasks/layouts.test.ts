import { standardTaskLayout, taskLayout, type TaskLayoutSection } from "./layouts";
import { expect, test } from "bun:test";

const id = "f21c16ca-8be0-48ee-a54f-83cf3f34a930";

test("rejects placements outside the grid or for fields outside their section", () => {
  const layout = standardTaskLayout(id);
  layout.sections[0]!.placements = { status: { x: 6, y: 0, w: 6, h: 1 } };
  expect(taskLayout.safeParse(layout).success).toBe(true);
  const cases: NonNullable<TaskLayoutSection["placements"]>[] = [
    { status: { x: 8, y: 0, w: 6, h: 1 } },
    { status: { x: 0, y: 0, w: 6, h: 0 } },
    { status: { x: 0, y: -1, w: 6, h: 1 } },
    { status: { x: 0.5, y: 0, w: 6, h: 1 } },
    { missing: { x: 0, y: 0, w: 6, h: 1 } },
  ];
  for (const placements of cases) {
    layout.sections[0]!.placements = placements;
    expect(taskLayout.safeParse(layout).success).toBe(false);
  }
});
