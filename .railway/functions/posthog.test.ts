import {
  createPostHogMeetingPublisher,
  meetingUsageReport,
  postHogMeetingEvents,
} from "./meeting-usage";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function report() {
  return meetingUsageReport(
    {
      day: "2026-12-07",
      service: "sfu",
      resourceId: "app",
      samples: [
        { subjectId: "", mediaType: "", egressBytes: 1_000_000_000, ingressBytes: 100 },
        { subjectId: "session", mediaType: "VIDEO", egressBytes: 1_000_000_000, ingressBytes: 100 },
      ],
    },
    {
      day: "2026-12-07",
      service: "turn",
      resourceId: "key",
      samples: [
        { subjectId: "", mediaType: "", egressBytes: 50, ingressBytes: 10 },
        { subjectId: "org:org-a", mediaType: "", egressBytes: 50, ingressBytes: 10 },
        { subjectId: "org:idle-org", mediaType: "", egressBytes: 0, ingressBytes: 0 },
      ],
    },
    [{ sessionId: "session", organizationId: "org-a" }],
  );
}

test("typed usage events have an exclusive UTC range, personless organization identity, and separate services", () => {
  const events = postHogMeetingEvents(report(), "account");
  const usage = events.filter((e) => e.event === "meeting_usage_recorded");
  expect(usage.map((e) => e.properties.service)).toEqual(["sfu", "turn"]);
  expect(usage[0]).toMatchObject({
    distinct_id: "organization:org-a",
    timestamp: "2026-12-07T00:00:00.000Z",
    options: { process_person_profile: false, disable_skew_correction: true },
    properties: {
      organization_id: "org-a",
      usage_start: "2026-12-07T00:00:00.000Z",
      usage_end: "2026-12-08T00:00:00.000Z",
      service: "sfu",
      usage_source: "cloudflare",
      egress_bytes: 1_000_000_000,
      estimated_cost_usd_before_allowance: 0.05,
      video_egress_bytes: 1_000_000_000,
    },
  });
  expect(usage[0]?.properties).not.toHaveProperty("usage_date");
  expect(usage[0]?.properties).not.toHaveProperty("sfu_total_egress_bytes");
  const summary = events.find((e) => e.event === "meeting_usage_reported");
  expect(summary?.properties).toMatchObject({
    cloudflare_account_id: "account",
    cloudflare_app_id: "app",
    cloudflare_turn_key_id: "key",
    sfu_total_egress_bytes: 1_000_000_000,
  });
  expect(events).toHaveLength(3);
});

test("event IDs are stable across retries and differ by service, organization and account", () => {
  const first = postHogMeetingEvents(report(), "account");
  expect(postHogMeetingEvents(report(), "account").map((e) => e.uuid)).toEqual(
    first.map((e) => e.uuid),
  );
  expect(new Set(first.map((e) => e.uuid)).size).toBe(first.length);
  expect(postHogMeetingEvents(report(), "other-account")[0]?.uuid).not.toBe(first[0]?.uuid);
  const otherOrganization = report();
  otherOrganization.organizations = otherOrganization.organizations.map((row) => ({
    ...row,
    organizationId: "org-b",
  }));
  expect(postHogMeetingEvents(otherOrganization, "account")[0]?.uuid).not.toBe(first[0]?.uuid);
});

test("PostHog delivery waits for per-event acknowledgements rather than trusting HTTP 200", async () => {
  let submitted: unknown;
  const publish = createPostHogMeetingPublisher(
    { apiKey: "phc_test", accountId: "account" },
    async (url, init) => {
      expect(url).toBe("https://us.i.posthog.com/i/v1/analytics/events");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer phc_test");
      const body = JSON.parse(await new Response(init?.body).text());
      submitted = body;
      return Response.json({
        results: Object.fromEntries(
          body.batch.map((e: { uuid: string }) => [e.uuid, { result: "ok" }]),
        ),
      });
    },
  );
  await publish(report());
  expect(submitted).toMatchObject({
    batch: [
      { event: "meeting_usage_recorded" },
      { event: "meeting_usage_recorded" },
      { event: "meeting_usage_reported" },
    ],
  });
});

test("502 events use two bounded requests rather than one request per organization", async () => {
  const usage = report();
  const row = usage.organizations.find((organization) => organization.organizationId === "org-a")!;
  usage.organizations = Array.from({ length: 501 }, (_, index) => ({
    ...row,
    organizationId: `org-${index}`,
    turnEgressBytes: 0,
    turnIngressBytes: 0,
  }));
  const batchSizes: number[] = [];
  const publish = createPostHogMeetingPublisher(
    { apiKey: "phc_test", accountId: "account" },
    async (_url, init) => {
      const body = JSON.parse(await new Response(init?.body).text());
      batchSizes.push(body.batch.length);
      return Response.json({
        results: Object.fromEntries(
          body.batch.map((e: { uuid: string }) => [e.uuid, { result: "ok" }]),
        ),
      });
    },
  );
  await publish(usage);
  expect(batchSizes).toEqual([500, 2]);
});

for (const result of ["drop", "retry", "missing"]) {
  test(`an HTTP-successful PostHog ${result} result fails the report for retry`, async () => {
    const publish = createPostHogMeetingPublisher(
      { apiKey: "phc_test", accountId: "account" },
      async (_url, init) => {
        const body = JSON.parse(await new Response(init?.body).text());
        return Response.json({
          results: Object.fromEntries(
            body.batch.flatMap((e: { uuid: string }, index: number) => {
              if (index < body.batch.length - 1) return [[e.uuid, { result: "ok" }]];
              return result === "missing" ? [] : [[e.uuid, { result }]];
            }),
          ),
        });
      },
    );
    await rejects(publish(report()), /PostHog meeting analytics failed/);
  });
}
