import { assistantRequest, request } from "../test-support";
import { attentionEntries } from "./inbox";
import { attentionNoticeLabel, attentionNotices } from "./notices";
import { expect, test } from "bun:test";

test("visible requests do not create pills, even after their turn completes", () => {
  const entries = attentionEntries(
    {
      requests: [request()],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  expect(attentionNotices(entries, new Set(["request:request"]))).toEqual([]);
  expect(attentionNotices(entries, new Set())[0]?.entries[0]?.id).toBe("request:request");
});

test("a proposal that can only be dismissed asks for a look, not an approval", () => {
  const blocked = assistantRequest({
    id: "deleted-target",
    kind: "proposal",
    payload: { type: "proposal", summary: "Delete 1 task" },
    proposal: {
      action: { tool: "delete_records", input: { recordType: "task", recordIds: ["task"] } },
      actionHash: "hash",
      outcome: null,
      deletedRecordIds: ["task"],
    },
  });
  const entries = attentionEntries(
    { requests: [blocked], turns: [], items: [], refreshInMs: null },
    [],
  );
  expect(attentionNoticeLabel(attentionNotices(entries, new Set())[0]!.entries)).toBe("Needs you");
});

test("another decision by the same agent stays discoverable and agents are counted once", () => {
  const entries = attentionEntries(
    {
      requests: [
        request(),
        request({ id: "second" }),
        request({
          id: "third",
          userAgentId: "other",
          agent: { actorId: "other", name: "Nova", avatar: "100000", provider: null },
        }),
      ],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  const groups = attentionNotices(entries, new Set());
  expect(groups).toHaveLength(2);
  expect(attentionNoticeLabel(groups[0]!.entries)).toBe("2 decisions");
  const filtered = attentionNotices(entries, new Set(["request:request"]));
  expect(filtered[0]!.entries.map((entry) => entry.id)).toEqual(["request:second"]);
  expect(attentionNoticeLabel(filtered[0]!.entries)).toBe("Needs your answer");
});
