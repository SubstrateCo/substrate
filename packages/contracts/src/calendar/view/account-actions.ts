import type { CalendarAccountView, CalendarView } from "../index.ts";

/** What a connected account's card and its calendar rows can ask the settings screen to do. */
export interface CalendarAccountActions {
  onRecordsInteractions: (calendar: CalendarView, value: boolean) => void;
  onPause: (calendar: CalendarView, paused: boolean) => void;
  onSync: (calendar: CalendarView) => void;
  onBackfill: (calendar: CalendarView) => void;
  onDisconnect: (calendar: CalendarView) => void;
  onReconnect: (calendar: CalendarView) => void;
  onSyncAccount: (account: CalendarAccountView) => void;
  onAddCalendars: (account: CalendarAccountView) => void;
  onRemoveAccount: (account: CalendarAccountView) => void;
  onReconnectAccess: () => void;
}
