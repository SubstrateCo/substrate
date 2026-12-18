import {
  backfillPastDays,
  calendarSyncIntervalMs,
  maxMeetingPeople,
  type AttendeeRole,
  type CalendarAttendeeView,
  type CalendarEventKind,
  type CalendarProvider,
  type CalendarSyncStatus,
  type CalendarView,
  type CalendarConnectionState,
  type MeetingOutcome,
  type MeetingSkipReason,
} from "@substrate/contracts/calendar";

import { formatRelativeTime, formatShortDate, type DateInput } from "@/lib/format/date";

export const providerLabels: Record<CalendarProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

export type StatusTone = "neutral" | "working" | "success" | "warning" | "destructive";

type SyncSummaryInput = Pick<
  CalendarView,
  | "provider"
  | "syncStatus"
  | "syncErrorCode"
  | "syncing"
  | "lastSyncedAt"
  | "nextSyncAt"
  | "syncWindowStart"
>;

type SyncHint = { kind: "disconnected" | "paused" | "syncing" | "problem"; label: string };
export type SyncSummary = { text: string; detail?: string; tone: "default" | "warning" };

interface SyncStatusMeta {
  label: string;
  tone: StatusTone;
  /** True while the worker can claim and run syncs for this status. */
  canSync: boolean;
  hint?: SyncHint;
  summary: (
    calendar: SyncSummaryInput,
    now: DateInput,
    provider: string,
  ) => Omit<SyncSummary, "tone"> & { tone?: SyncSummary["tone"] };
}

const syncStatusMeta: Record<CalendarSyncStatus, SyncStatusMeta> = {
  pending: {
    label: "Waiting",
    tone: "neutral",
    canSync: true,
    summary: (c, now) => ({
      text: `Next sync imports events since ${formatShortDate(c.syncWindowStart, now)}`,
    }),
  },
  active: {
    label: "Up to date",
    tone: "success",
    canSync: true,
    summary: (c, now) => {
      const scheduled = onSchedule(c.lastSyncedAt, c.nextSyncAt, now);
      return {
        text: lastSyncedLabel(scheduled.lastSyncedAt, now),
        detail: scheduled.nextSyncAt
          ? `Next sync ${inMinutes(scheduled.nextSyncAt, now)}`
          : undefined,
      };
    },
  },
  error: {
    label: "Error",
    tone: "destructive",
    canSync: true,
    hint: { kind: "problem", label: "Last sync failed" },
    summary: (c, now) => ({
      text: syncErrorLabel(c.syncErrorCode, c.provider),
      detail: c.nextSyncAt ? `Retrying ${inMinutes(c.nextSyncAt, now)}` : undefined,
      tone: "warning",
    }),
  },
  // Its account's notice warns once and offers the fix, so each calendar row stays quiet.
  reauth_required: {
    label: "Not syncing",
    tone: "neutral",
    canSync: false,
    hint: { kind: "problem", label: "Reconnect needed" },
    summary: (_c, _now, provider) => ({ text: `Resumes after you reconnect ${provider}.` }),
  },
  paused: {
    label: "Paused",
    tone: "neutral",
    canSync: false,
    hint: { kind: "paused", label: "Sync paused" },
    summary: () => ({ text: "Paused. Events don’t update until you resume." }),
  },
  disconnected: {
    label: "Disconnected",
    tone: "neutral",
    canSync: false,
    hint: { kind: "disconnected", label: "Disconnected" },
    summary: () => ({ text: "Not syncing. Meetings it recorded are kept." }),
  },
};

export const syncStatusLabels: Record<CalendarSyncStatus, { label: string; tone: StatusTone }> =
  syncStatusMeta;

/** A sync run holds the calendar right now, whatever its stored status. */
export const syncingLabel = { label: "Syncing", tone: "working" } as const satisfies {
  label: string;
  tone: StatusTone;
};

const meetingSkipReasonLabels: Record<MeetingSkipReason, string> = {
  interactions_off: "Interactions are off for this calendar",
  before_interactions_from: "Ended before this calendar started creating interactions",
  not_a_meeting: "Not a meeting",
  cancelled: "Cancelled",
  all_day: "All-day event",
  private: "Private event",
  owner_declined: "You declined",
  owner_not_attending: "You weren’t invited. It’s on a calendar someone shared with you",
  no_other_people: "No other people",
  too_many_people: `More than ${maxMeetingPeople} people`,
  no_external_attendees: "No outside attendees",
};

const nonMeetingKindLabels: Record<Exclude<CalendarEventKind, "default">, string> = {
  from_gmail: "Added by Gmail from a confirmation email",
  focus_time: "Focus time",
  out_of_office: "Out of office",
  working_location: "Working location",
  birthday: "Birthday",
  other: "Not a meeting",
};

function skipReasonLabel(reason: MeetingSkipReason, kind: CalendarEventKind) {
  if (reason === "not_a_meeting" && kind !== "default") return nonMeetingKindLabels[kind];
  return meetingSkipReasonLabels[reason];
}

const attendeeRoles: Record<AttendeeRole, { label: string; order: number }> = {
  self: { label: "You", order: 1 },
  contact: { label: "Contact", order: 2 },
  new_contact: { label: "Will be added as contact", order: 2 },
  member: { label: "Org member", order: 3 },
  resource: { label: "Room", order: 4 },
  declined: { label: "Declined", order: 5 },
};

export function attendeeRoleLabel(role: AttendeeRole, outcome: MeetingOutcome["state"]) {
  if (role === "new_contact" && outcome === "skipped") return "Not a contact";
  return attendeeRoles[role].label;
}

const guestNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortAttendees<
  T extends Pick<CalendarAttendeeView, "role" | "isOrganizer" | "displayName" | "email">,
>(attendees: readonly T[]) {
  return [...attendees].sort(
    (a, b) =>
      Number(b.isOrganizer) - Number(a.isOrganizer) ||
      attendeeRoles[a.role].order - attendeeRoles[b.role].order ||
      guestNames.compare(a.displayName ?? a.email, b.displayName ?? b.email),
  );
}

const outcomeSummaries: Record<
  Exclude<MeetingOutcome["state"], "skipped">,
  { title: string; description: string }
> = {
  upcoming: {
    title: "Upcoming",
    description: "Interactions are recorded for outside attendees after the meeting ends.",
  },
  pending: {
    title: "Interactions pending",
    description: "This meeting has ended. Interactions are recorded on the next sync.",
  },
  recorded: {
    title: "Recorded",
    description: "Each outside attendee has an interaction for this meeting.",
  },
};

export function meetingOutcomeSummary(outcome: MeetingOutcome, kind: CalendarEventKind) {
  if (outcome.state === "skipped")
    return { title: "Skipped", description: skipReasonLabel(outcome.reason, kind) };
  return outcomeSummaries[outcome.state];
}

export function lastSyncedLabel(lastSyncedAt: string | null, now: DateInput = Date.now()) {
  if (!lastSyncedAt) return "Not synced yet";
  const relative = formatRelativeTime(lastSyncedAt, now);
  if (!relative) return "Not synced yet";
  if (relative === "now") return "Last synced just now";
  return /^\d+[mhd]$/.test(relative) ? `Last synced ${relative} ago` : `Last synced ${relative}`;
}

export function calendarActions(calendar: CalendarConnectionState) {
  const disconnected = calendar.syncStatus === "disconnected";
  return {
    pause: !disconnected && calendar.syncStatus !== "paused",
    resume: calendar.syncStatus === "paused",
    backfill: !disconnected,
    disconnect: !disconnected,
    reconnect: disconnected && calendar.credentialAccountId !== null,
    sync: canSyncNow(calendar),
  };
}

/** Only a calendar the worker can claim can be asked to sync now. */
export function canSyncNow(calendar: Pick<CalendarView, "syncStatus">) {
  return syncStatusMeta[calendar.syncStatus].canSync;
}

// Server sync error codes are open-ended strings; unknown codes fall back to a general reason.
const syncErrors = new Map<string, (provider: string) => string>([
  ["provider_unreachable", (provider) => `Couldn’t reach ${provider}.`],
  ["provider_forbidden", (provider) => `${provider} refused access to this calendar.`],
  ["provider_paging", (provider) => `${provider} sent an incomplete list of events.`],
  ["credential_unavailable", () => "Couldn’t use this account’s sign-in."],
  ["calendar_scope_missing", () => "This account doesn’t share calendar access."],
  ["reauth_required", () => "The account’s sign-in expired."],
]);

/** A plain-language reason for a failed sync. */
export function syncErrorLabel(code: string | null, provider: CalendarProvider) {
  const name = providerLabels[provider];
  if (code && /^provider_http_5\d\d$/.test(code)) return `${name} had a temporary problem.`;
  return syncErrors.get(code ?? "")?.(name) ?? "The last sync didn’t finish.";
}

function inMinutes(at: string, now: DateInput) {
  const minutes = Math.ceil((Date.parse(at) - new Date(now).getTime()) / 60_000);
  return minutes <= 0 ? "in a moment" : `in ${minutes} min`;
}

/** What a calendar's sync is doing now, and what happens next. */
export function syncSummary(calendar: SyncSummaryInput, now: DateInput = Date.now()): SyncSummary {
  const meta = syncStatusMeta[calendar.syncStatus];
  if (meta.canSync && calendar.syncing) return { text: "Syncing now…", tone: "default" };
  return { tone: "default", ...meta.summary(calendar, now, providerLabels[calendar.provider]) };
}

/**
 * The last and next sync of an active calendar as its schedule has them now. A scheduled sync
 * that changes nothing does not refresh open views, so once its time has passed it counts as run;
 * a sync that fails or changes events refreshes the calendar.
 */
function onSchedule(lastSyncedAt: string | null, nextSyncAt: string | null, now: DateInput) {
  const due = nextSyncAt ? Date.parse(nextSyncAt) : Number.NaN;
  const at = new Date(now).getTime();
  if (!lastSyncedAt || !(due <= at)) return { lastSyncedAt, nextSyncAt };
  const last = due + Math.floor((at - due) / calendarSyncIntervalMs) * calendarSyncIntervalMs;
  return {
    lastSyncedAt: new Date(last).toISOString(),
    nextSyncAt: new Date(last + calendarSyncIntervalMs).toISOString(),
  };
}

/** The sidebar's short sync state for a calendar, or null when it is simply up to date. */
export function calendarSyncHint(
  calendar: Pick<CalendarView, "syncStatus" | "syncing">,
): SyncHint | null {
  const meta = syncStatusMeta[calendar.syncStatus];
  if (meta.canSync && calendar.syncing) return { kind: "syncing", label: "Syncing now" };
  return meta.hint ?? null;
}

/** True while a backfill would still bring in older meetings. */
export function pastYearAvailable(
  calendar: Pick<CalendarView, "syncStatus" | "interactionsFrom" | "syncWindowStart">,
  now: DateInput = Date.now(),
) {
  if (!canSyncNow(calendar)) return false;
  const floor = new Date(now).getTime() - backfillPastDays * 86_400_000;
  return (
    Date.parse(calendar.interactionsFrom) > floor || Date.parse(calendar.syncWindowStart) > floor
  );
}
