import { SessionChildren } from "./children.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";

test("a nested child must have a parent in this turn", async () => {
  const sessions = new SessionChildren();
  sessions.open("root");
  await Effect.runPromise(
    sessions.run(
      "root",
      Effect.sync(() => sessions.associate("root", "parent")),
    ),
  );
  await Effect.runPromise(
    sessions.run(
      "root",
      Effect.sync(() => {
        sessions.associate("parent", "child");
        expect(sessions.root("child")).toBeUndefined();
        sessions.associate("root", "parent");
        sessions.associate("parent", "child");
        expect(sessions.root("child")).toBe("root");
      }),
    ),
  );
});
