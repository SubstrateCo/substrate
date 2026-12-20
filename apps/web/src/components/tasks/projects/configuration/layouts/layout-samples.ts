import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

export type SampleContentMode = "populated" | "empty" | "long";

export const sampleContentOptions = [
  { value: "populated", label: "Populated" },
  { value: "empty", label: "Empty" },
  { value: "long", label: "Long" },
] as const;

const populatedDescription =
  "Coordinate the next release with the team.\n\n- Review the release notes\n- Confirm the rollout checklist\n- Share the final update";

export const sampleTaskContent = {
  populated: {
    title: "Prepare the next product release",
    assignee: "Alex Morgan",
    description: populatedDescription,
    fileName: "Release checklist.pdf",
    discussion: "The release notes are ready. Let’s review them before the team sync.",
    subtask: "Confirm rollout checklist",
  },
  empty: {
    title: "Plan my week",
    assignee: "",
    description: "",
    fileName: "",
    discussion: "",
    subtask: "",
  },
  long: {
    title:
      "Coordinate the international product release, complete the accessibility review, and prepare the customer support handover across all regional teams",
    assignee: "Alexandra Morgan-Rodríguez · International customer experience",
    description: `Coordinate the international release with product, support, and regional teams. Confirm that each team has an owner and a recovery plan before scheduling the rollout.\n\n## Readiness checklist\n\n- Review accessibility feedback from the pilot and document each follow-up.\n- Confirm regional support coverage, translated release notes, and the rollback decision.\n- Record unresolved dependencies and agree who will communicate changes.\n\n## Reference\n\nTracking reference: RELEASE_2027_INTERNATIONAL_CUSTOMER_EXPERIENCE_ACCESSIBILITY_AND_SUPPORT_HANDOVER_0123456789\n\nThe final review must include the rollout window, monitoring plan, success criteria, and the people who can stop the release. Keep the handover clear enough for someone outside the project to follow without another meeting.`,
    fileName:
      "International product release — accessibility findings and regional customer-support handover — final review.pdf",
    discussion:
      "The regional support teams have reviewed the proposed rollout. Before we confirm the date, please check the translated release notes, the overnight escalation rota, and the outstanding accessibility feedback. Tracking reference: CUSTOMER_SUPPORT_HANDOVER_AND_ACCESSIBILITY_REVIEW_2027_0123456789.",
    subtask:
      "Confirm the rollout checklist with regional support leads and document the escalation and rollback decisions for each launch window",
  },
} satisfies Record<
  SampleContentMode,
  {
    title: string;
    assignee: string;
    description: string;
    fileName: string;
    discussion: string;
    subtask: string;
  }
>;

export function sampleFieldValue(
  type: ProjectTaskConfiguration["fields"][number]["type"],
  mode: SampleContentMode,
  index: number,
): string | number | boolean | undefined {
  if (mode === "empty") return undefined;
  if (type === "boolean") return index % 2 === 0;
  if (type === "number") {
    const values = mode === "long" ? [1234567.89, -42.5, 0] : [8, 0, 2.5];
    return values[index % values.length]!;
  }
  if (mode === "long")
    return "Regional customer support handover: confirm ownership, escalation coverage, accessibility findings, and release readiness. Reference: INTERNATIONAL_RELEASE_CUSTOMER_EXPERIENCE_2027_ACCESSIBILITY_0123456789";
  return ["Release planning", "Waiting for review", "Personal follow-up"][index % 3]!;
}

export function sampleItemHasContent(id: string, mode: SampleContentMode) {
  return (
    mode !== "empty" ||
    ![
      "blockers",
      "description",
      "subtasks",
      "links",
      "attachments",
      "sourceAttachments",
      "discussion",
      "context",
    ].includes(id)
  );
}
