import type { Message } from "../../types";
import { messageRows, timelineRows } from "./message-grouping";
import { expect, test } from "bun:test";

const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 10, day, hour, minute).toISOString();

const message = (id: string, author: string, createdAt: string, extra: Partial<Message> = {}) =>
  ({
    id,
    body: id,
    authorName: author,
    authorActorEntityId: author,
    authorType: "human",
    authorExternal: false,
    createdAt,
    threadId: null,
    replyCount: 0,
    reactions: [],
    ...extra,
  }) satisfies Message;

const layout = (messages: Message[]) =>
  messageRows(messages).map(({ message, newDay, grouped }) => [message.id, newDay, grouped]);

test("consecutive messages from one author within five minutes share a header", () => {
  expect(
    layout([
      message("a", "alice", at(8, 9, 0)),
      message("b", "alice", at(8, 9, 4)),
      message("c", "alice", at(8, 9, 10)),
      message("d", "bob", at(8, 9, 11)),
    ]),
  ).toEqual([
    ["a", true, false],
    ["b", false, true],
    ["c", false, false],
    ["d", false, false],
  ]);
});

test("a new day starts a new group and gets a divider", () => {
  expect(
    layout([message("a", "alice", at(7, 23, 58)), message("b", "alice", at(8, 0, 1))]),
  ).toEqual([
    ["a", true, false],
    ["b", true, false],
  ]);
});

const deleted = { deletedAt: at(8, 12, 0) };

const timeline = (messages: Message[], pinned?: (message: Message) => boolean) =>
  timelineRows(messages, pinned).map((entry) =>
    entry.kind === "message"
      ? [entry.message.id, entry.grouped]
      : {
          run: entry.rows.map(({ message, grouped }) => [message.id, grouped]),
          authors: entry.authors.map((author) => author.id),
        },
  );

test("a single deleted message keeps its own row", () => {
  expect(
    timeline([
      message("a", "alice", at(8, 9, 0)),
      message("b", "alice", at(8, 9, 1), deleted),
      message("c", "alice", at(8, 9, 2)),
    ]),
  ).toEqual([
    ["a", false],
    ["b", true],
    ["c", true],
  ]);
});

test("adjacent deleted messages from several authors collapse into one run", () => {
  expect(
    timeline([
      message("a", "alice", at(8, 9, 0)),
      message("b", "alice", at(8, 9, 1), deleted),
      message("c", "bob", at(8, 9, 2), deleted),
      message("d", "bob", at(8, 9, 3), deleted),
      message("e", "alice", at(8, 9, 4), deleted),
    ]),
  ).toEqual([
    ["a", false],
    {
      run: [
        ["b", false],
        ["c", false],
        ["d", true],
        ["e", false],
      ],
      authors: ["b", "c"],
    },
  ]);
});

test("the message after a run shows its header", () => {
  expect(
    timeline([
      message("a", "alice", at(8, 9, 0), deleted),
      message("b", "alice", at(8, 9, 1), deleted),
      message("c", "alice", at(8, 9, 2)),
    ]),
  ).toEqual([
    {
      run: [
        ["a", false],
        ["b", true],
      ],
      authors: ["a"],
    },
    ["c", false],
  ]);
});

test("a pinned deleted message splits the run and keeps its own row", () => {
  expect(
    timeline(
      [
        message("a", "alice", at(8, 9, 0), deleted),
        message("b", "alice", at(8, 9, 1), deleted),
        message("c", "alice", at(8, 9, 2), deleted),
        message("d", "alice", at(8, 9, 3), deleted),
      ],
      (row) => row.id === "b",
    ),
  ).toEqual([
    ["a", false],
    ["b", true],
    {
      run: [
        ["c", false],
        ["d", true],
      ],
      authors: ["c"],
    },
  ]);
});

test("a new day starts a new run", () => {
  const entries = timelineRows([
    message("a", "alice", at(7, 23, 58), deleted),
    message("b", "alice", at(7, 23, 59), deleted),
    message("c", "alice", at(8, 0, 1), deleted),
    message("d", "alice", at(8, 0, 2), deleted),
  ]);
  expect(entries.map((entry) => entry.kind === "deleted-run" && [entry.id, entry.newDay])).toEqual([
    ["a", true],
    ["c", true],
  ]);
});

const settled = { settledAt: at(8, 12, 0) };

const folds = (messages: Message[], open?: (message: Message) => boolean) =>
  timelineRows(messages, undefined, open && ((row) => !!row.settledAt && !open(row))).map((entry) =>
    entry.kind === "message"
      ? [entry.message.id, entry.grouped]
      : [entry.kind, entry.rows.map(({ message }) => message.id)],
  );

test("a single settled message folds on its own, and the next message shows its header", () => {
  expect(
    folds([
      message("a", "alice", at(8, 9, 0)),
      message("b", "alice", at(8, 9, 1), settled),
      message("c", "alice", at(8, 9, 2)),
    ]),
  ).toEqual([
    ["a", false],
    ["settled-run", ["b"]],
    ["c", false],
  ]);
});

test("adjacent settled messages fold into one run that a new day splits", () => {
  expect(
    folds([
      message("a", "alice", at(7, 23, 57), settled),
      message("b", "bob", at(7, 23, 58), settled),
      message("c", "alice", at(8, 0, 1), settled),
      message("d", "bob", at(8, 0, 2)),
    ]),
  ).toEqual([
    ["settled-run", ["a", "b"]],
    ["settled-run", ["c"]],
    ["d", false],
  ]);
});

test("a deleted message between settled messages splits them into separate runs", () => {
  expect(
    folds([
      message("a", "alice", at(8, 9, 0), settled),
      message("b", "alice", at(8, 9, 1), deleted),
      message("c", "alice", at(8, 9, 2), deleted),
      message("d", "alice", at(8, 9, 3), settled),
    ]),
  ).toEqual([
    ["settled-run", ["a"]],
    ["deleted-run", ["b", "c"]],
    ["settled-run", ["d"]],
  ]);
});

test("a settled message left open keeps its own row and splits the run", () => {
  expect(
    folds(
      [
        message("a", "alice", at(8, 9, 0), settled),
        message("b", "bob", at(8, 9, 1), settled),
        message("c", "alice", at(8, 9, 2), settled),
      ],
      (row) => row.id === "b",
    ),
  ).toEqual([
    ["settled-run", ["a"]],
    ["b", false],
    ["settled-run", ["c"]],
  ]);
});

test("agent messages keep their header so each reply shows its work status", () => {
  const agent = { authorType: "agent" as const };
  expect(
    layout([message("a", "bot", at(8, 9, 0), agent), message("b", "bot", at(8, 9, 1), agent)]),
  ).toEqual([
    ["a", true, false],
    ["b", false, false],
  ]);
});
