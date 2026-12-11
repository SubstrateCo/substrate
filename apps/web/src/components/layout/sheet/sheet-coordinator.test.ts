import { createSheetCoordinator } from "./sheet-coordinator";
import { expect, test } from "bun:test";

test("a utility replaces another utility without dismissing its URL-backed record", async () => {
  const sheets = createSheetCoordinator(async () => true);
  const closed: string[] = [];
  await sheets.open("record", {
    label: "Task",
    transient: false,
    dismiss: () => closed.push("record"),
  });
  await sheets.open("links", {
    label: "Shared links",
    transient: true,
    dismiss: () => closed.push("links"),
  });
  await sheets.open("members", {
    label: "Members",
    transient: true,
    dismiss: () => closed.push("members"),
  });
  expect(sheets.snapshot().active).toBe("members");
  expect(closed).toEqual(["links"]);
  sheets.remove("members");
  expect(sheets.snapshot().active).toBe("record");
});

test("cancelled draft confirmation keeps the record active", async () => {
  const sheets = createSheetCoordinator(async () => false);
  let cancelled = false;
  await sheets.open("record", { label: "Task", transient: false, dismiss: () => {} });
  await sheets.open("links", {
    label: "Shared links",
    transient: true,
    dismiss: () => {
      cancelled = true;
    },
  });
  expect(sheets.snapshot().active).toBe("record");
  expect(cancelled).toBe(true);
});

test("late confirmation cannot cover a newer navigation", async () => {
  let answer: (allow: boolean) => void = () => {};
  const sheets = createSheetCoordinator(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  await sheets.open("record", { label: "Task", transient: false, dismiss: () => {} });
  const pending = sheets.open("links", {
    label: "Shared links",
    transient: true,
    dismiss: () => {},
  });
  await sheets.open("next", { label: "Contact", transient: false, dismiss: () => {} });
  answer(true);
  await pending;
  expect(sheets.snapshot().active).toBe("next");
});

test("navigation dismisses transient panels and preserves the URL-backed selection", async () => {
  const sheets = createSheetCoordinator(async () => true);
  let closed = false;
  await sheets.open("record", { label: "Task", transient: false, dismiss: () => {} });
  await sheets.open("transcript", {
    label: "Transcript",
    transient: true,
    dismiss: () => {
      closed = true;
    },
  });
  sheets.navigate();
  expect(closed).toBe(true);
  expect(sheets.snapshot().active).toBe("record");
});

test("closing a pending utility cannot reopen it after confirmation", async () => {
  let answer: (allow: boolean) => void = () => {};
  const sheets = createSheetCoordinator(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  await sheets.open("record", { label: "Task", transient: false, dismiss: () => {} });
  const pending = sheets.open("links", {
    label: "Shared links",
    transient: true,
    dismiss: () => {},
  });
  sheets.remove("links");
  answer(true);
  await pending;
  expect(sheets.snapshot().active).toBe("record");
});

test("utility return cues name the covered thread, with a record taking precedence", async () => {
  const sheets = createSheetCoordinator(async () => true);
  const closeAside = sheets.registerAside("Thread");
  await sheets.open("links", { label: "Shared links", transient: true, dismiss: () => {} });
  expect(sheets.snapshot().returnLabel).toBe("Thread");
  await sheets.open("record", { label: "Task", transient: false, dismiss: () => {} });
  await sheets.open("links", { label: "Shared links", transient: true, dismiss: () => {} });
  expect(sheets.snapshot().returnLabel).toBe("Task");
  closeAside();
  expect(sheets.snapshot().returnLabel).toBe("Task");
});
