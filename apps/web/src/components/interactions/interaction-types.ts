import type { InteractionSourceEvent } from "@substrate/contracts/calendar";
import type { InteractionKind } from "@substrate/contracts/context/interactions";

import type { getInteractionActivity, getInteractionTimeline } from "@/api/context/interactions";
import { Calendar, Mail, MessageSquare, Layers, NotebookPen, Phone } from "lucide-react";

export type InteractionActivity = Awaited<ReturnType<typeof getInteractionActivity>>;
export type InteractionRow = Awaited<ReturnType<typeof getInteractionTimeline>>["items"][number];
export type InteractionSources = Readonly<Record<string, InteractionSourceEvent>>;

export const interactionSections = [
  "dashboard",
  "timeline",
  "people",
  "companies",
  "person",
  "company",
] as const;
export type InteractionSection = (typeof interactionSections)[number];
export const interactionProfileTabs = ["activity", "map"] as const;
export type InteractionProfileTab = (typeof interactionProfileTabs)[number];
export const interactionLoggedBy = ["me", "anyone"] as const;

export const interactionOrigins = {
  manual: { tag: "Manual", short: "Manual", long: "Logged manually" },
  message_publication: {
    tag: "Published from message",
    short: "Published",
    long: "Published from message",
  },
  calendar_event: { tag: "From meeting", short: "Meeting", long: "Recorded from meeting" },
} satisfies Record<InteractionRow["origin"], { tag: string; short: string; long: string }>;

export const interactionTypes = {
  email: {
    label: "Email",
    icon: Mail,
    color: "var(--chart-1)",
    textClass: "text-chart-1",
  },
  meeting: {
    label: "Meeting",
    icon: Calendar,
    color: "var(--chart-2)",
    textClass: "text-chart-2",
  },
  call: {
    label: "Call",
    icon: Phone,
    color: "var(--chart-3)",
    textClass: "text-chart-3",
  },
  message: {
    label: "Message",
    icon: MessageSquare,
    color: "var(--chart-5)",
    textClass: "text-chart-5",
  },
  note: {
    label: "Internal note",
    icon: NotebookPen,
    color: "var(--chart-4)",
    textClass: "text-chart-4",
  },
  other: {
    label: "Other",
    icon: Layers,
    color: "var(--chart-6)",
    textClass: "text-chart-6",
  },
} satisfies Record<
  InteractionKind,
  { label: string; icon: typeof Mail; color: string; textClass: string }
>;

/** The participants as one short phrase: "Ada", "Ada and Bo", or "Ada, Bo and 3 others". */
export function participantNames(participants: readonly { name: string }[]) {
  const [first, second, ...rest] = participants.map((participant) => participant.name);
  if (!first) return "No contact you can read";
  if (!second) return first;
  if (!rest.length) return `${first} and ${second}`;
  return `${first}, ${second} and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
}
