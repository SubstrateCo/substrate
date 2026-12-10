import { meetingUsageReport, type MeetingUsageSnapshot } from "./meeting-usage";
import { expect, test } from "bun:test";

test("a shared meeting attributes receiver usage to each participant's own organization", () => {
  const snapshot: MeetingUsageSnapshot = {
    day: "2026-12-07",
    resourceId: "app",
    service: "sfu",
    samples: [
      { subjectId: "", mediaType: "", egressBytes: 1000, ingressBytes: 50 },
      { subjectId: "a", mediaType: "VIDEO", egressBytes: 300, ingressBytes: 0 },
      { subjectId: "b", mediaType: "AUDIO", egressBytes: 600, ingressBytes: 50 },
      { subjectId: "unknown", mediaType: "VIDEO", egressBytes: 100, ingressBytes: 0 },
    ],
  };
  const report = meetingUsageReport(snapshot, undefined, [
    { sessionId: "a", organizationId: "org-a" },
    { sessionId: "b", organizationId: "org-b" },
  ]);
  expect(report.organizations).toMatchObject([
    { organizationId: "org-a", sfuEgressBytes: 300, videoEgressBytes: 300 },
    { organizationId: "org-b", sfuEgressBytes: 600, audioEgressBytes: 600 },
  ]);
  expect(report.organizations[0]?.estimatedSfuCostUsdBeforeAllowance).toBeCloseTo(0.000000015, 12);
  expect(report.unmappedSfuEgressBytes).toBe(100);
  expect(report.sfuReconciliationGapBytes).toBe(100);
  expect(report.turnTotalEgressBytes).toBeNull();
});

test("TURN and SFU estimates remain separate and sampling discrepancies stay visible", () => {
  const report = meetingUsageReport(
    {
      day: "2026-12-07",
      service: "sfu",
      resourceId: "app",
      samples: [
        { subjectId: "", mediaType: "", egressBytes: 1_000_000_000, ingressBytes: 0 },
        { subjectId: "session", mediaType: "VIDEO", egressBytes: 1_000_000_000, ingressBytes: 0 },
      ],
    },
    {
      day: "2026-12-07",
      service: "turn",
      resourceId: "key",
      samples: [
        { subjectId: "", mediaType: "", egressBytes: 100, ingressBytes: 0 },
        { subjectId: "org:org", mediaType: "", egressBytes: 110, ingressBytes: 0 },
      ],
    },
    [{ sessionId: "session", organizationId: "org" }],
  );
  expect(report.organizations[0]).toMatchObject({
    sfuEgressBytes: 1_000_000_000,
    turnEgressBytes: 110,
    estimatedSfuCostUsdBeforeAllowance: 0.05,
  });
  expect(report.turnReconciliationGapBytes).toBe(-10);
  expect(report.costNote).toContain("do not add");
});
