import { GoogleUnavailable } from "./errors";
import { googlePages, type GooglePage } from "./paging";
import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";

type Page = GooglePage & { items: string[] };

function pages(fixtures: Page[]) {
  const tokens: (string | undefined)[] = [];
  const stream = googlePages((pageToken) =>
    Effect.sync(() => {
      tokens.push(pageToken);
      const page = fixtures.shift();
      if (!page) throw new Error("No more fixture pages.");
      return page;
    }),
  );
  return { stream, tokens };
}

test("pages follow nextPageToken and end with the last page's sync token", async () => {
  const { stream, tokens } = pages([
    { items: ["a"], nextPageToken: "p2" },
    { items: ["b"], nextPageToken: "p3", nextSyncToken: "ignored" },
    { items: ["c"], nextSyncToken: "sync-1" },
  ]);
  const result = await Effect.runPromise(Stream.runCollect(stream));
  expect(result.flatMap((page) => page.items)).toEqual(["a", "b", "c"]);
  expect(tokens).toEqual([undefined, "p2", "p3"]);
  expect(result.at(-1)?.nextSyncToken).toBe("sync-1");
});

test("a terminal page at the limit succeeds without requesting another page", async () => {
  const { stream, tokens } = pages(
    Array.from({ length: 200 }, (_, index) => ({
      items: [],
      nextPageToken: index < 199 ? `p${index}` : undefined,
    })),
  );
  expect(await Effect.runPromise(Stream.runCollect(stream))).toHaveLength(200);
  expect(tokens).toHaveLength(200);
});

test("a list that never ends stops at the page limit", async () => {
  const { stream, tokens } = pages(
    Array.from({ length: 201 }, (_, index) => ({ items: [], nextPageToken: `p${index}` })),
  );
  let error: unknown;
  try {
    await Effect.runPromise(Stream.runCollect(stream));
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(GoogleUnavailable);
  expect(error).toMatchObject({ errorCode: "provider_paging" });
  expect(tokens).toHaveLength(200);
});
