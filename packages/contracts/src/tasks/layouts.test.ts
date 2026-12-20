import { standardTaskLayout, taskLayout, type TaskLayoutSection } from "./layouts";
import { expect, test } from "bun:test";

const id = "f21c16ca-8be0-48ee-a54f-83cf3f34a930";

test("layout placements survive parsing without changing unplaced defaults", () => {
  const layout = standardTaskLayout(id);
  expect(taskLayout.parse(layout)).toEqual(layout);
  const section = layout.sections[0]!;
  section.placements = { status: { x: 0, y: 0, w: 6, h: 2 } };
  expect(taskLayout.parse(layout).sections[0]?.placements).toEqual(section.placements);
});

test("rejects placements outside the grid or for fields outside their section", () => {
  const cases: NonNullable<TaskLayoutSection["placements"]>[] = [
    { status: { x: 8, y: 0, w: 6, h: 1 } },
    { status: { x: 0, y: 0, w: 6, h: 0 } },
    { status: { x: 0, y: -1, w: 6, h: 1 } },
    { status: { x: 0.5, y: 0, w: 6, h: 1 } },
    { missing: { x: 0, y: 0, w: 6, h: 1 } },
  ];
  for (const placements of cases) {
    const layout = standardTaskLayout(id);
    layout.sections[0]!.placements = placements;
    expect(taskLayout.safeParse(layout).success).toBe(false);
  }
});
