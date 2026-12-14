import { expect, mock, test } from "bun:test";

// The router splits the workspace component but eagerly imports its search validator.
await mock.module("@/components/interactions/interactions-workspace", () => ({
  InteractionsWorkspace: () => null,
}));

test("interaction search validates both scopes without loading any filter UI at startup", async () => {
  const before = new Set(Object.keys(require.cache));
  const { Route } = await import("@/routes/_authenticated/_frame/_workspace/interactions/index");
  const search = Route.options.validateSearch!;
  if (!("safeParse" in search)) throw new Error("Missing interaction search schema");
  expect(search.parse({}).loggedBy).toBe("me");
  expect(search.parse({ loggedBy: "anyone" }).loggedBy).toBe("anyone");
  expect(search.safeParse({ loggedBy: "unknown" }).success).toBe(false);
  const loaded = Object.keys(require.cache).filter((path) => !before.has(path));
  expect(loaded.filter((path) => /components[/\\]filters[/\\]/.test(path))).toEqual([]);
});
