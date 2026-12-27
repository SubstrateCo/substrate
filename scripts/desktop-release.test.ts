import { ensurePull, getPull, hasPendingRelease } from "./desktop-release";
import { expect, test } from "bun:test";

const repo = "fixture/substrate";
const branch = "release/desktop-123";
const workflow = "https://example.invalid/actions/runs/123";

function pull(number: number, state = "open", merged = false) {
  return {
    number,
    state,
    merged,
    merge_commit_sha: merged ? "merged-sha" : null,
    head: { sha: `sha-${number}` },
    base: { ref: "main" },
  };
}

function fixture(pulls: ReturnType<typeof pull>[]) {
  const created: Record<string, string>[] = [];
  const request = <T>(path: string, fields?: Record<string, string>): T => {
    if (fields) created.push(fields);
    const number = /\/pulls\/(\d+)$/.exec(path)?.[1];
    // GitHub's list endpoint has merged_at, not the detail endpoint's merged boolean.
    const summaries = pulls.map(({ number, state, merged }) => ({
      number,
      state,
      merged_at: merged ? "2026-12-27T00:00:00Z" : null,
    }));
    let response: ReturnType<typeof pull> | typeof summaries | undefined;
    if (fields) response = pull(42);
    else if (number) response = pulls.find((p) => p.number === Number(number));
    else response = summaries;
    // SAFETY: Each endpoint receives its documented list, detail or creation response.
    return response as T;
  };
  return { request, created };
}

test("release reruns replace a closed unmerged PR after its branch was deleted", () => {
  const f = fixture([pull(1, "closed")]);
  // No usable PR means preparation uses the new-branch path when ls-remote is empty.
  expect(getPull(repo, branch, f.request)).toBeUndefined();
  expect(ensurePull(repo, branch, "3.0.0", workflow, f.request).number).toBe(42);
  expect(f.created).toEqual([
    {
      head: branch,
      base: "main",
      title: "chore(desktop): release 3.0.0",
      body: `Automated desktop release 3.0.0.\n\nBoth platform builds must succeed before this workflow merges and tags the source, then publishes the installers.\n\nWorkflow: ${workflow}`,
    },
  ]);
});

test.each([pull(2), pull(3, "closed", true)])(
  "release reruns preserve a usable PR $number without creating another",
  (usable) => {
    const f = fixture([pull(1, "closed"), usable]);
    expect(ensurePull(repo, branch, "3.0.0", workflow, f.request)).toEqual(usable);
    expect(f.created).toEqual([]);
  },
);

test("pending release guard finds a release beyond the first 100 open PRs", () => {
  const request = <T>(path: string): T => {
    const page = new URL(`https://example.invalid/${path}`).searchParams.get("page");
    // SAFETY: Each response is an open-PR list with the head.ref field requested by the guard.
    return (
      page === "1"
        ? Array.from({ length: 100 }, (_, i) => ({ head: { ref: `feature/${i}` } }))
        : [{ head: { ref: branch } }]
    ) as T;
  };
  expect(hasPendingRelease(repo, request)).toBe(true);
});

test("pending release guard permits preparation when all pages contain unrelated PRs", () => {
  const request = <T>(path: string): T => {
    const page = new URL(`https://example.invalid/${path}`).searchParams.get("page");
    // SAFETY: Both pages have the same open-PR response shape.
    return (
      page === "1" ? Array.from({ length: 100 }, (_, i) => ({ head: { ref: `feature/${i}` } })) : []
    ) as T;
  };
  expect(hasPendingRelease(repo, request)).toBe(false);
});

test("release PR lookup skips a full page of closed unmerged attempts", () => {
  const request = <T>(path: string): T => {
    if (path.endsWith("/pulls/101")) {
      // SAFETY: This endpoint requests the selected PR's full detail.
      return pull(101) as T;
    }
    const page = new URL(`https://example.invalid/${path}`).searchParams.get("page");
    // SAFETY: Both pages are pull-request list responses.
    return (
      page === "1"
        ? Array.from({ length: 100 }, (_, number) => ({ number, state: "closed", merged_at: null }))
        : [{ number: 101, state: "open", merged_at: null }]
    ) as T;
  };
  expect(getPull(repo, branch, request)?.number).toBe(101);
});

test("release preparation does not treat GitHub inspection errors as an absent PR", () => {
  const f = fixture([]);
  const request = <T>(path: string, fields?: Record<string, string>): T => {
    if (!fields) throw new Error("GitHub inspection failed");
    return f.request<T>(path, fields);
  };
  expect(() => ensurePull(repo, branch, "3.0.0", workflow, request)).toThrow(
    "GitHub inspection failed",
  );
  expect(f.created).toEqual([]);
});
