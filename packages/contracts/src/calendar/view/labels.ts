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
  type MeetingOutcome,
  type MeetingSkipReason,
} from "@substrate/contracts/calendar";
import {
  formatRelativeTime,
  formatShortDate,
  type DateInput,
} from "@substrate/contracts/format/date";

export const providerLabels: Record<CalendarProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

export type StatusTone = "neutral" | "working" | "success" | "warning" | "destructive";

export const syncStatusLabels: Record<CalendarSyncStatus, { label: string; tone: StatusTone }> = {
  pending: { label: "Waiting", tone: "neutral" },
  active: { label: "Up to date", tone: "success" },
  error: { label: "Error", tone: "destructive" },
  // Its account's notice warns once and offers the fix, so each calendar row stays quiet.
  reauth_required: { label: "Not syncing", tone: "neutral" },
  paused: { label: "Paused", tone: "neutral" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

/** A sync run holds the calendar right now, whatever its stored status. */
export const syncingLabel = { label: "Syncing", tone: "working" } as const satisfies {
  label: string;
  tone: StatusTone;
};

export const meetingSkipReasonLabels: Record<MeetingSkipReason, string> = {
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

const attendeeRoleLabels: Record<AttendeeRole, string> = {
  self: "You",
  contact: "Contact",
  new_contact: "Will be added as contact",
  member: "Org member",
  resource: "Room",
  declined: "Declined",
};

export function attendeeRoleLabel(role: AttendeeRole, outcome: MeetingOutcome["state"]) {
  if (role === "new_contact" && outcome === "skipped") return "Not a contact";
  return attendeeRoleLabels[role];
}

const roleOrder: Record<AttendeeRole, number> = {
  self: 1,
  contact: 2,
  new_contact: 2,
  member: 3,
  resource: 4,
  declined: 5,
};

const guestNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortAttendees<
  T extends Pick<CalendarAttendeeView, "role" | "isOrganizer" | "displayName" | "email">,
>(attendees: readonly T[]) {
  return [...attendees].sort(
    (a, b) =>
      Number(b.isOrganizer) - Number(a.isOrganizer) ||
      roleOrder[a.role] - roleOrder[b.role] ||
      guestNames.compare(a.displayName ?? a.email, b.displayName ?? b.email),
  );
}

export function meetingOutcomeSummary(outcome: MeetingOutcome, kind: CalendarEventKind) {
  switch (outcome.state) {
    case "upcoming":
      return {
        title: "Upcoming",
        description: "Interactions are recorded for outside attendees after the meeting ends.",
      };
    case "pending":
      return {
        title: "Interactions pending",
        description: "This meeting has ended. Interactions are recorded on the next sync.",
      };
    case "recorded":
      return {
        title: "Recorded",
        description: "Each outside attendee has an interaction for this meeting.",
      };
    case "skipped":
      return { title: "Skipped", description: skipReasonLabel(outcome.reason, kind) };
  }
}

export function lastSyncedLabel(lastSyncedAt: string | null, now: DateInput = Date.now()) {
  if (!lastSyncedAt) return "Not synced yet";
  const relative = formatRelativeTime(lastSyncedAt, now);
  if (!relative) return "Not synced yet";
  if (relative === "now") return "Last synced just now";
  return /^\d+[mhd]$/.test(relative) ? `Last synced ${relative} ago` : `Last synced ${relative}`;
}

export function calendarActions(
  calendar: Pick<CalendarView, "syncStatus" | "credentialAccountId">,
) {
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
  return ["pending", "active", "error"].includes(calendar.syncStatus);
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

function minutesUntil(at: string, now: DateInput) {
  return Math.ceil((Date.parse(at) - new Date(now).getTime()) / 60_000);
}

function inMinutes(at: string, now: DateInput) {
  const minutes = minutesUntil(at, now);
  return minutes <= 0 ? "in a moment" : `in ${minutes} min`;
}

export type SyncSummary = { text: string; detail?: string; tone: "default" | "warning" };

/** What a calendar's sync is doing now, and what happens next. */
export function syncSummary(
  calendar: Pick<
    CalendarView,
    | "provider"
    | "syncStatus"
    | "syncErrorCode"
    | "syncing"
    | "lastSyncedAt"
    | "nextSyncAt"
    | "syncWindowStart"
  >,
  now: DateInput = Date.now(),
): SyncSummary {
  const provider = providerLabels[calendar.provider];
  const status = calendar.syncStatus;
  if (status === "disconnected")
    return { text: "Not syncing. Meetings it recorded are kept.", tone: "default" };
  if (status === "paused")
    return { text: "Paused. Events don’t update until you resume.", tone: "default" };
  if (status === "reauth_required")
    return { text: `Resumes after you reconnect ${provider}.`, tone: "default" };
  if (calendar.syncing) return { text: "Syncing now…", tone: "default" };
  const next = calendar.nextSyncAt;
  if (calendar.syncStatus === "error")
    return {
      text: syncErrorLabel(calendar.syncErrorCode, calendar.provider),
      detail: next ? `Retrying ${inMinutes(next, now)}` : undefined,
      tone: "warning",
    };
  if (calendar.syncStatus === "pending")
    return {
      text: `Next sync imports events since ${formatShortDate(calendar.syncWindowStart, now)}`,
      tone: "default",
    };
  const scheduled = onSchedule(calendar.lastSyncedAt, next, now);
  return {
    text: lastSyncedLabel(scheduled.lastSyncedAt, now),
    detail: scheduled.nextSyncAt ? `Next sync ${inMinutes(scheduled.nextSyncAt, now)}` : undefined,
    tone: "default",
  };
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
): { kind: "disconnected" | "paused" | "syncing" | "problem"; label: string } | null {
  if (calendar.syncStatus === "disconnected")
    return { kind: "disconnected", label: "Disconnected" };
  if (calendar.syncStatus === "paused") return { kind: "paused", label: "Sync paused" };
  if (calendar.syncStatus === "reauth_required")
    return { kind: "problem", label: "Reconnect needed" };
  if (calendar.syncing) return { kind: "syncing", label: "Syncing now" };
  if (calendar.syncStatus === "error") return { kind: "problem", label: "Last sync failed" };
  return null;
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
