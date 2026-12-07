import { calendarSyncIntervalMs } from "@substrate/contracts/calendar";
import type { MeetingNotification } from "@substrate/contracts/desktop/screen-notifications-ipc";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import type { CalendarFeedEvent } from "../../transport/calendar-feed.ts";
import type { ReminderStore } from "../reminder-store.ts";
import type { ScreenNotificationCenter } from "../screen-notification-center.ts";
import { systemClock, type CancelTimer, type Clock } from "../timers.ts";
import { joinableConferenceURL } from "./conference-url.ts";

const minute = 60_000;
const pastWindow = 15 * minute;
const futureWindow = 12 * 60 * minute;
const startedLifetime = 10 * minute;
const lateLimit = 5 * minute;
const snoozeAfterStart = minute;
const heartbeat = 30_000;
const hintDebounce = 2_000;
/** While realtime is ready, hints refresh the feed; a read then only keeps the 12 h window ahead. */
const windowRefresh = futureWindow / 2;

interface Meeting {
  id: string;
  entityId: string;
  title: string;
  startsAt: number;
  endsAt: number;
  expiresAt: number;
  calendarName: string;
  color: string | null;
  joinURL: string | null;
}

export interface CalendarEventTarget {
  organizationId: string;
  eventId: string;
  date: string;
}

export function localDate(at: number) {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function qualifies(event: CalendarFeedEvent, now: number) {
  return (
    event.kind === "default" &&
    !event.allDay &&
    event.status !== "cancelled" &&
    event.selfResponseStatus !== "declined" &&
    Date.parse(event.endsAt) > now
  );
}

function meeting(event: CalendarFeedEvent): Meeting {
  const startsAt = Date.parse(event.startsAt);
  const endsAt = Date.parse(event.endsAt);
  return {
    id: `meeting:${event.entityId}:${new Date(startsAt).toISOString()}`,
    entityId: event.entityId,
    title: event.title.trim().slice(0, 500) || "Untitled meeting",
    startsAt,
    endsAt,
    expiresAt: Math.min(endsAt, startsAt + startedLifetime),
    calendarName: event.calendarName.slice(0, 200),
    color: event.color && event.color.length <= 32 ? event.color : null,
    joinURL: joinableConferenceURL(event.conferenceUrl),
  };
}

export function createMeetingReminders(options: {
  read(
    organizationId: string,
    range: { from: Date; until: Date },
  ): Promise<CalendarFeedEvent[] | null>;
  sessionKey(): string;
  center: Pick<ScreenNotificationCenter, "post" | "update" | "retract" | "register">;
  store: ReminderStore;
  openExternal(url: string): void;
  openEvent(target: CalendarEventTarget): void;
  clock?: Clock;
}) {
  const clock = options.clock ?? systemClock;
  const { center, store } = options;
  let generation = 0;
  let organizationId: string | null = null;
  let sessionKey = "";
  let meetings = new Map<string, Meeting>();
  const shown = new Map<string, string>();
  const seen = new Set<string>();
  const createdAt = new Map<string, number>();
  let work = Promise.resolve();
  let due: CancelTimer | undefined;
  let pulse: CancelTimer | undefined;
  let poll: CancelTimer | undefined;
  let hint: CancelTimer | undefined;
  // Whether the socket is ready, so calendar hints reach this feed.
  let live = false;

  const current = (epoch: number) => generation === epoch && options.sessionKey() === sessionKey;

  function stopTimers() {
    for (const cancel of [due, pulse, poll, hint]) cancel?.();
    due = pulse = poll = hint = undefined;
  }

  function retractAll() {
    for (const id of shown.keys()) center.retract(id);
    shown.clear();
  }

  function disconnect() {
    generation++;
    organizationId = null;
    stopTimers();
    retractAll();
    meetings = new Map<string, Meeting>();
    seen.clear();
    createdAt.clear();
  }

  function card(
    item: Meeting,
    phase: MeetingNotification["payload"]["phase"],
    now: number,
  ): MeetingNotification {
    const created = createdAt.get(item.id) ?? now;
    createdAt.set(item.id, created);
    const joinable = item.joinURL !== null;
    return {
      id: item.id,
      kind: "meeting",
      priority: "normal",
      createdAt: new Date(created).toISOString(),
      expiresAt: new Date(item.expiresAt).toISOString(),
      payload: {
        title: item.title,
        startsAt: new Date(item.startsAt).toISOString(),
        endsAt: new Date(item.endsAt).toISOString(),
        calendarName: item.calendarName,
        color: item.color,
        phase,
        joinable,
      },
      actions: joinable ? ["join", "open", "snooze", "dismiss"] : ["open", "snooze", "dismiss"],
    };
  }

  function hide(id: string) {
    if (shown.delete(id)) center.retract(id);
  }

  function phaseAt(item: Meeting, now: number, lead: number) {
    if (now >= item.expiresAt || now < item.startsAt - lead) return null;
    return now < item.startsAt ? "upcoming" : "started";
  }

  function evaluate() {
    due?.();
    due = undefined;
    if (!organizationId) return;
    if (options.sessionKey() !== sessionKey) {
      disconnect();
      return;
    }
    const { enabled, leadMinutes } = store.settings();
    if (!enabled) {
      retractAll();
      return;
    }
    const now = clock.now();
    const lead = leadMinutes * minute;
    let next = Infinity;
    const later = (at: number) => {
      if (at > now) next = Math.min(next, at);
    };
    for (const item of meetings.values()) {
      const snoozed = store.snoozedUntil(item.id);
      const late = !seen.has(item.id) && now - item.startsAt >= lateLimit;
      const suppressed = snoozed !== null || store.isDismissed(item.id);
      const phase = phaseAt(item, now, lead);
      if (!phase || late || suppressed) {
        hide(item.id);
      } else {
        const value = card(item, phase, now);
        const signature = JSON.stringify(value);
        const previous = shown.get(item.id);
        if (previous !== signature) {
          if (previous) center.update(value);
          else center.post(value);
          shown.set(item.id, signature);
        }
        seen.add(item.id);
      }
      later(item.startsAt - lead);
      later(item.startsAt);
      later(item.expiresAt);
      if (snoozed !== null) later(snoozed);
    }
    if (next !== Infinity) due = clock.setTimeout(evaluate, next - now);
  }

  function beat() {
    evaluate();
    pulse = clock.setTimeout(beat, heartbeat);
  }

  /**
   * The next read without a hint: one sync interval after the last read, or while realtime is
   * ready, before the window it read ends.
   */
  function schedulePoll() {
    poll?.();
    poll = clock.setTimeout(() => void refresh(), live ? windowRefresh : calendarSyncIntervalMs);
  }

  function apply(events: CalendarFeedEvent[] | null) {
    const now = clock.now();
    const next = new Map<string, Meeting>();
    for (const event of events ?? []) {
      if (!qualifies(event, now)) continue;
      const item = meeting(event);
      next.set(item.id, item);
    }
    for (const id of shown.keys()) if (!next.has(id)) hide(id);
    meetings = next;
    evaluate();
  }

  function refresh(): Promise<void> {
    evaluate();
    const id = organizationId;
    if (!id) return Promise.resolve();
    const epoch = generation;
    work = work
      .then(async () => {
        if (!current(epoch)) return;
        schedulePoll();
        if (!store.settings().enabled) {
          apply(null);
          return;
        }
        const now = clock.now();
        const events = await options.read(id, {
          from: new Date(now - pastWindow),
          until: new Date(now + futureWindow),
        });
        if (current(epoch)) apply(events);
      })
      .catch(() => {});
    return work;
  }

  function connect(id: string | null): Promise<void> {
    const key = options.sessionKey();
    if (!id || id !== organizationId || key !== sessionKey) {
      disconnect();
      organizationId = id;
      sessionKey = key;
      if (!id) return Promise.resolve();
      beat();
    }
    return refresh();
  }

  /** Changes that can move, add or remove a meeting in the feed of this workspace. */
  function changesFeed(event: Extract<RealtimeUpdate, { type: "change" }>) {
    if (!organizationId || event.organizationId !== organizationId) return false;
    if (event.domain === "context" || event.domain === "organization") return true;
    return (
      event.domain === "records" &&
      (event.entityType === "calendar" || event.entityType === "calendar_event")
    );
  }

  function receive(event: RealtimeUpdate): Promise<void> {
    if (event.type === "status") {
      const wasLive = live;
      if (event.status !== "connected") live = false;
      if (event.status === "forbidden") disconnect();
      // Hints stop with the socket: read each sync interval until it is ready again.
      else if (wasLive && !live && organizationId) schedulePoll();
      return Promise.resolve();
    }
    if (event.type === "ready") {
      live = true;
      return refresh();
    }
    if (event.type !== "change") return Promise.resolve();
    if (event.domain === "access" || event.domain === "session") return refresh();
    if (changesFeed(event)) {
      hint?.();
      hint = clock.setTimeout(() => {
        hint = undefined;
        void refresh();
      }, hintDebounce);
    }
    return Promise.resolve();
  }

  const target = (notification: MeetingNotification) => {
    const item = meetings.get(notification.id);
    return item && organizationId && shown.has(item.id) ? item : undefined;
  };
  function dismiss(item: Meeting) {
    store.dismiss(item.id, item.expiresAt);
    hide(item.id);
    evaluate();
  }
  center.register("meeting", {
    join(notification) {
      const item = target(notification);
      const url = item && joinableConferenceURL(item.joinURL);
      if (!item || !url) return;
      options.openExternal(url);
      dismiss(item);
    },
    open(notification) {
      const item = target(notification);
      if (!item || !organizationId) return;
      options.openEvent({
        organizationId,
        eventId: item.entityId,
        date: localDate(item.startsAt),
      });
      dismiss(item);
    },
    snooze(notification) {
      const item = target(notification);
      if (!item) return;
      const now = clock.now();
      const until = now < item.startsAt ? item.startsAt : now + snoozeAfterStart;
      if (until >= item.expiresAt) {
        dismiss(item);
        return;
      }
      store.snooze(item.id, until);
      hide(item.id);
      evaluate();
    },
    dismiss(notification) {
      const item = target(notification);
      if (item) dismiss(item);
    },
  });

  return { connect, disconnect, receive, refresh };
}
