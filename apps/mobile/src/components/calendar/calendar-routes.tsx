import { googleLinkOutcomes } from "@substrate/contracts/integrations/google-link";

import { useEffect } from "react";

import { CalendarScreen } from "./calendar-screen";
import { CalendarEventScreen } from "./event/calendar-event-detail";
import { CalendarSettings } from "./settings/calendar-settings";
import { ScreenHeader, WorkspaceScreen } from "@/components/workspace/screen";
import { calendarHref, openCalendarEvent, openCalendarSettings } from "@/features/calendar/routes";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

/**
 * The Calendar tab's start. A link to an event (`?eventId=`) or to settings (`?section=settings`)
 * pushes that screen on top, so Back returns to the calendar.
 */
export function CalendarHomeRoute() {
  const { userId, organizationId } = useWorkspace();
  const params = useLocalSearchParams<{ eventId?: string; section?: string; link?: string }>();
  const eventId = firstParam(params.eventId);
  const settings = firstParam(params.section) === "settings";
  const link = googleLinkOutcomes.find((outcome) => outcome === firstParam(params.link));
  useEffect(() => {
    if (!eventId && !settings) return;
    router.setParams({ eventId: undefined, section: undefined, link: undefined });
    if (settings) router.push(asHref(calendarHref.settings(link)));
    if (eventId) router.push(asHref(calendarHref.event(eventId)));
  }, [eventId, settings, link]);
  return (
    <WorkspaceScreen testID="calendar-home">
      <CalendarScreen
        scope={{ userId, organizationId }}
        onOpenEvent={(event) => openCalendarEvent(event.entityId)}
        onOpenSettings={openCalendarSettings}
      />
    </WorkspaceScreen>
  );
}

export function CalendarEventRoute() {
  const { userId, organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ eventId?: string }>();
  return (
    <WorkspaceScreen testID="calendar-event-screen">
      <CalendarEventScreen
        scope={{ userId, organizationId }}
        eventId={firstParam(params.eventId) ?? ""}
        onClose={() => navigation.back()}
        onOpenRecord={navigation.openRecord}
        onOpenConversation={navigation.openConversation}
        onOpenSettings={openCalendarSettings}
      />
    </WorkspaceScreen>
  );
}

export function CalendarSettingsRoute() {
  const { userId, organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ link?: string }>();
  const link = googleLinkOutcomes.find((outcome) => outcome === firstParam(params.link));
  return (
    <WorkspaceScreen testID="calendar-settings-screen">
      <ScreenHeader title="Calendar settings" onBack={() => navigation.back()} />
      <CalendarSettings scope={{ userId, organizationId }} link={link} />
    </WorkspaceScreen>
  );
}
