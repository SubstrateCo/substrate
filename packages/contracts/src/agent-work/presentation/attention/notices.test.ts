import { request } from "../test-support";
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

test("another decision by the same agent stays discoverable and agents are counted once", () => {
  const entries = attentionEntries(
    {
      requests: [
        request(),
        request({ id: "second" }),
        request({ id: "third", userAgentId: "other", agent: { actorId: "other", name: "Nova" } }),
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
