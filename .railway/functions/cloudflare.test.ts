import { createCloudflareMeetingAnalytics } from "./meeting-usage";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { z } from "zod";

test("SFU imports include account totals and session/media attribution", async () => {
  const requests: unknown[] = [];
  const analytics = createCloudflareMeetingAnalytics(
    { accountId: "account", apiToken: "secret" },
    async (_url, init) => {
      requests.push(JSON.parse(z.string().parse(init?.body)));
      return Response.json({
        data: {
          viewer: {
            accounts: [
              {
                total: [{ sum: { egressBytes: 120, ingressBytes: 30 } }],
                sessions: [
                  {
                    dimensions: { sessionId: "receiver", trackType: "VIDEO" },
                    sum: { egressBytes: 100, ingressBytes: 20 },
                  },
                ],
              },
            ],
          },
        },
        errors: null,
      });
    },
  );
  expect(await analytics.sfu("2026-12-07", "app")).toEqual({
    day: "2026-12-07",
    service: "sfu",
    resourceId: "app",
    samples: [
      { subjectId: "", mediaType: "", egressBytes: 120, ingressBytes: 30 },
      { subjectId: "receiver", mediaType: "VIDEO", egressBytes: 100, ingressBytes: 20 },
    ],
  });
  expect(requests).toEqual([
    {
      query: `query MeetingSfuUsage($accountTag: string!, $filters: AccountCallsUsageAdaptiveGroupsFilter_InputObject!) {
          viewer { accounts(filter: {accountTag: $accountTag}) {
            total: callsUsageAdaptiveGroups(limit: 1, filter: $filters) {
              sum { egressBytes ingressBytes }
            }
            sessions: callsUsageAdaptiveGroups(limit: 10000, filter: $filters) {
              dimensions { sessionId trackType }
              sum { egressBytes ingressBytes }
            }
          } }
        }`,
      variables: {
        accountTag: "account",
        filters: {
          appId: "app",
          datetime_geq: "2026-12-07T00:00:00.000Z",
          datetime_lt: "2026-12-08T00:00:00.000Z",
        },
      },
    },
  ]);
});

test("partial GraphQL errors never become a successful zero-usage import", async () => {
  const analytics = createCloudflareMeetingAnalytics(
    { accountId: "account", apiToken: "secret" },
    async () =>
      Response.json({ data: { viewer: { accounts: [] } }, errors: [{ message: "private" }] }),
  );
  await rejects(analytics.sfu("2026-12-07", "app"), /Cloudflare meeting analytics failed/);
});

test("TURN queries one organization's tag at a time and retains an independent account total", async () => {
  const filters: unknown[] = [];
  const analytics = createCloudflareMeetingAnalytics(
    { accountId: "account", apiToken: "secret" },
    async (_url, init) => {
      const { variables } = JSON.parse(z.string().parse(init?.body));
      filters.push(variables.filters);
      return Response.json({
        data: {
          viewer: { accounts: [{ usage: [{ sum: { egressBytes: 50, ingressBytes: 10 } }] }] },
        },
      });
    },
  );
  const result = await analytics.turn("2026-12-07", "key", ["org-a", "org-b"]);
  expect(result.samples.map((s) => s.subjectId)).toEqual(["", "org:org-a", "org:org-b"]);
  expect(filters).toEqual([
    {
      keyId: "key",
      datetime_geq: "2026-12-07T00:00:00.000Z",
      datetime_lt: "2026-12-08T00:00:00.000Z",
    },
    {
      keyId: "key",
      datetime_geq: "2026-12-07T00:00:00.000Z",
      datetime_lt: "2026-12-08T00:00:00.000Z",
      customIdentifier: "org:org-a",
    },
    {
      keyId: "key",
      datetime_geq: "2026-12-07T00:00:00.000Z",
      datetime_lt: "2026-12-08T00:00:00.000Z",
      customIdentifier: "org:org-b",
    },
  ]);
});

test("invalid calendar days are rejected before any provider request", async () => {
  const analytics = createCloudflareMeetingAnalytics(
    { accountId: "account", apiToken: "secret" },
    async () => {
      throw new Error("must not call");
    },
  );
  await rejects(analytics.sfu("2026-02-30", "app"), /YYYY-MM-DD/);
});

test("a full result page is rejected rather than silently dropping sessions", async () => {
  const analytics = createCloudflareMeetingAnalytics(
    { accountId: "account", apiToken: "secret" },
    async () =>
      Response.json({
        data: {
          viewer: {
            accounts: [
              {
                total: [{ sum: { egressBytes: 10_001, ingressBytes: 0 } }],
                sessions: Array.from({ length: 10_000 }, (_, i) => ({
                  dimensions: { sessionId: `session-${i}`, trackType: "AUDIO" },
                  sum: { egressBytes: 1, ingressBytes: 0 },
                })),
              },
            ],
          },
        },
      }),
  );
  await rejects(analytics.sfu("2026-12-07", "app"), /refusing an incomplete day/);
});
