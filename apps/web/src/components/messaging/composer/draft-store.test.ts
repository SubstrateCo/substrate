import { createDraftStore } from "./draft-store";
import { expect, test } from "bun:test";

test("a keystroke in one composer notifies that composer, not the thread composer beside it", () => {
  const drafts = createDraftStore();
  const notified: string[] = [];
  drafts.subscribe("org:c1:channel", () => notified.push("channel"));
  drafts.subscribe("org:c1:t1", () => notified.push("thread"));

  for (const text of ["H", "He", "Hel", "Hell", "Hello"]) drafts.set("org:c1:channel", text);
  expect(notified).toEqual(["channel", "channel", "channel", "channel", "channel"]);
  expect(drafts.get("org:c1:channel")).toBe("Hello");

  drafts.set("org:c1:channel", "Hello");
  drafts.clear("org:c1:channel", "Hel");
  expect(drafts.get("org:c1:channel")).toBe("Hello");
  expect(notified).toHaveLength(5);
  drafts.clear("org:c1:channel", "Hello");
  expect(drafts.get("org:c1:channel")).toBe("");
  expect(notified).toHaveLength(6);
});

test("a draft the person lost access to is dropped and its composer is told", () => {
  const drafts = createDraftStore();
  const notified: string[] = [];
  drafts.set("org:c1:channel", "kept");
  drafts.set("org:c2:channel", "dropped");
  drafts.references.set("org:c2:channel", []);
  drafts.requests.set("org:c2:t1", { id: "upload", body: "attachment only" });
  drafts.subscribe("org:c2:channel", () => notified.push("c2"));
  drafts.keep((key) => !key.includes(":c2:"));
  expect(drafts.get("org:c1:channel")).toBe("kept");
  expect(drafts.get("org:c2:channel")).toBeUndefined();
  expect(drafts.references.has("org:c2:channel")).toBeFalse();
  expect(drafts.requests.has("org:c2:t1")).toBeFalse();
  expect(notified).toEqual(["c2"]);
});

test("recovery includes conversation and thread drafts even with no mounted composer", () => {
  const drafts = createDraftStore();
  drafts.set("org:c1:channel", "Unsent message");
  drafts.set("org:c2:t1", "Unsent reply");
  drafts.set("org:c3:channel", " ");
  expect(drafts.entries()).toEqual([
    ["org:c1:channel", "Unsent message"],
    ["org:c2:t1", "Unsent reply"],
  ]);
  drafts.clear("org:c1:channel", "Unsent message");
  expect(drafts.entries()).toEqual([["org:c2:t1", "Unsent reply"]]);
});

test("a send completed after access was lost cannot clear a new draft written after access returns", async () => {
  const drafts = createDraftStore();
  const key = "org:c1:channel";
  const delivered = Promise.withResolvers<void>();
  drafts.set(key, "Sent before revocation");
  const completed = delivered.promise.then(() => drafts.clear(key, "Sent before revocation"));
  drafts.keep(() => false);
  drafts.set(key, "New draft after access returns");
  drafts.set("org:c1:t1", "Independent thread draft");
  delivered.resolve();
  await completed;
  expect(drafts.get(key)).toBe("New draft after access returns");
  expect(drafts.get("org:c1:t1")).toBe("Independent thread draft");
});
