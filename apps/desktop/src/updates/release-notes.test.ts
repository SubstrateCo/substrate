import { releaseNotesBody } from "../../../../scripts/desktop-release-notes.ts";
import { loadReleaseNotes, selectReleaseNotes } from "./release-notes.ts";
import { expect, mock, test } from "bun:test";

function release(version: string, text = `New in ${version}`) {
  return {
    tag_name: `v${version}`,
    body: `${releaseNotesBody(text ? JSON.stringify([{ title: text, description: "A useful new feature." }]) : "")}Installer and source links.`,
    draft: false,
    prerelease: false,
  };
}

test("a missing checkpoint shows the installed release, not old or future announcements", () => {
  const releases = [release("1.0.4"), release("1.0.3"), release("1.0.2")];
  expect(selectReleaseNotes(releases, "1.0.3", null)).toEqual([
    { version: "1.0.3", title: "New in 1.0.3", description: "A useful new feature." },
  ]);
});

test("upgrades include skipped versions, even when the checkpoint is missing from the feed", () => {
  const releases = [
    release("1.0.11"),
    release("1.0.9"),
    release("1.0.10"),
    release("1.0.3"),
    { ...release("1.0.8"), draft: true },
    { ...release("1.0.7"), prerelease: true },
  ];
  expect(selectReleaseNotes(releases, "1.0.10", "1.0.4")).toEqual([
    { version: "1.0.10", title: "New in 1.0.10", description: "A useful new feature." },
    { version: "1.0.9", title: "New in 1.0.9", description: "A useful new feature." },
  ]);
});

test("highlights are unique, newest first, and capped at five features", () => {
  const releases = Array.from({ length: 8 }, (_, index) => release(`1.0.${index + 1}`));
  releases.push(release("1.0.9", "New in 1.0.8"));
  expect(selectReleaseNotes(releases, "1.0.9", "1.0.0").map((note) => note.version)).toEqual([
    "1.0.9",
    "1.0.7",
    "1.0.6",
    "1.0.5",
    "1.0.4",
  ]);
});

test("installer boilerplate and intentionally blank notes do not produce a popup", () => {
  expect(selectReleaseNotes([release("1.0.1", "")], "1.0.1", null)).toEqual([]);
  expect(selectReleaseNotes([release("1.0.1")], "1.0.1", "1.0.1")).toEqual([]);
});

const repository = { owner: "SubstrateCo", repo: "substrate" };

test("first launch fetches the exact installed tag, and network errors remain retryable", async () => {
  const fetcher = mock(async (_url: string, _init: RequestInit) => Response.json(release("1.0.3")));
  expect(
    await loadReleaseNotes({
      repository,
      current: "1.0.3",
      previous: null,
      fetch: fetcher,
    }),
  ).toEqual([{ version: "1.0.3", title: "New in 1.0.3", description: "A useful new feature." }]);
  expect(fetcher.mock.calls[0]?.[0]).toBe(
    "https://api.github.com/repos/SubstrateCo/substrate/releases/tags/v1.0.3",
  );
  expect(
    loadReleaseNotes({
      repository,
      current: "1.0.3",
      previous: null,
      fetch: async () => new Response("", { status: 503 }),
    }),
  ).rejects.toThrow("Could not load release notes.");
});

test("one installed release can supply four distinct feature announcements, including media", () => {
  const highlights = Array.from({ length: 4 }, (_, index) => ({
    title: `Feature ${index + 1}`,
    description: `A short description of feature ${index + 1}.`,
    media: {
      type: "image" as const,
      src: `https://github.com/user-attachments/assets/feature-${index + 1}.png`,
    },
  }));
  const current = { ...release("1.0.4"), body: releaseNotesBody(JSON.stringify(highlights)) };
  expect(selectReleaseNotes([current, release("1.0.3")], "1.0.4", null)).toEqual(
    highlights.map((highlight) => ({ ...highlight, version: "1.0.4" })),
  );
});

test("invalid published metadata is retryable rather than consumed as an empty release", () => {
  const current = { ...release("1.0.4"), body: "<!-- substrate:release-notes\nnot JSON\n-->" };
  expect(() => selectReleaseNotes([current], "1.0.4", null)).toThrow();
});

test("a stale public feed cannot consume notes, while a downgrade needs no fetch or checkpoint change", async () => {
  expect(
    loadReleaseNotes({
      repository,
      current: "1.0.3",
      previous: "1.0.1",
      fetch: async () => Response.json([release("1.0.2")]),
    }),
  ).rejects.toThrow("Installed release is not in the public feed yet.");
  const fetcher = mock(async () => Response.json([]));
  expect(
    await loadReleaseNotes({
      repository,
      current: "1.0.1",
      previous: "1.0.3",
      fetch: fetcher,
    }),
  ).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
