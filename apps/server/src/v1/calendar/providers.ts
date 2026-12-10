import {
  calendarProviders,
  implementedCalendarProviders,
  type CalendarProvider,
  type ProviderCalendar,
  type ProviderSyncResult,
} from "@substrate/contracts/calendar";

import type { ServerEnvironment } from "../../environment";
import { googleAccessToken, type GoogleTokenSource } from "../../integrations/google";
import {
  ProviderNotConfigured,
  ProviderNotImplemented,
  type CalendarProviderError,
} from "./errors";
import { createGoogleCalendar } from "./google";
import { Effect } from "effect";
import type { z } from "zod";

export interface CalendarAccountRef {
  userId: string;
  accountId: string;
}

export interface CalendarProviderAdapter {
  listCalendars(
    account: CalendarAccountRef,
  ): Effect.Effect<ProviderCalendar[], CalendarProviderError | z.ZodError>;
  syncEvents(
    account: CalendarAccountRef,
    input: {
      providerCalendarId: string;
      syncCursor: string | null;
      syncWindowStart: Date;
      now: Date;
    },
  ): Effect.Effect<ProviderSyncResult, CalendarProviderError | z.ZodError>;
}

export interface CalendarProviders {
  configured: CalendarProvider[];
  adapter(
    provider: CalendarProvider,
  ): Effect.Effect<CalendarProviderAdapter, ProviderNotConfigured | ProviderNotImplemented>;
}

export function createCalendarProviders(
  config: ServerEnvironment["calendarProviders"],
  auth: GoogleTokenSource,
): CalendarProviders {
  const adapters: Record<CalendarProvider, CalendarProviderAdapter | undefined> = {
    google:
      config.google &&
      createGoogleCalendar({
        accessToken: (account) => googleAccessToken({ auth, ...account, product: "calendar" }),
        refreshToken: (account) =>
          googleAccessToken({ auth, ...account, product: "calendar", forceRefresh: true }),
      }),
    microsoft: undefined,
  };
  return {
    configured: calendarProviders.filter((provider) => adapters[provider] !== undefined),
    adapter(provider) {
      const adapter = adapters[provider];
      if (adapter) return Effect.succeed(adapter);
      if (implementedCalendarProviders.some((implemented) => implemented === provider))
        return Effect.fail(new ProviderNotConfigured());
      return Effect.fail(new ProviderNotImplemented());
    },
  };
}
