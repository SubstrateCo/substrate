import { releaseNotesBody } from "./desktop-release-notes.ts";
import { expect, test } from "bun:test";

test("empty user-facing notes leave the release without an announcement block", () => {
  expect(releaseNotesBody(" \n ")).toBe("");
});

test("a malformed highlights file stops release preparation instead of publishing unusable notes", () => {
  expect(() => releaseNotesBody("Plain changelog text")).toThrow();
  expect(() => releaseNotesBody("a".repeat(20_001))).toThrow("at most 20,000");
});

test("human-readable GitHub notes accompany metadata without letting text close its comment", () => {
  const body = releaseNotesBody(
    JSON.stringify([
      {
        title: "Feature <!-- example -->",
        description: "Short announcement.",
      },
    ]),
  );
  const metadata = body.match(/<!-- substrate:release-notes\n([\s\S]*?)\n-->/)?.[1];
  expect(metadata).not.toContain("-->");
  expect(JSON.parse(metadata ?? "")).toEqual([
    {
      title: "Feature <!-- example -->",
      description: "Short announcement.",
    },
  ]);
  expect(body).toContain("## Feature <!-- example -->\n\nShort announcement.");
});
