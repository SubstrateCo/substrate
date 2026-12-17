import type {
  MeetingNotification,
  ScreenNotification,
  ScreenNotificationAction,
  ScreenNotificationsBridge,
} from "@substrate/contracts/desktop/screen-notifications-ipc";

import { useCallback, useEffect, useRef } from "react";

import { CalendarColorDot } from "@/components/calendar/calendar-color";
import { ThemedToaster } from "@/components/theme/themed-toaster";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useNow } from "@/hooks/timing/use-now";
import { meetingTiming } from "@/lib/screen-notifications/meeting-labels";
import { cn } from "cn";
import { Video, X } from "lucide-react";
import { toast } from "sonner";
export function ScreenNotificationHost({ bridge }: { bridge: ScreenNotificationsBridge }) {
  const interactive = useRef(false);
  const setInteractive = useCallback(
    (value: boolean) => {
      if (interactive.current === value) return;
      interactive.current = value;
      void bridge.setInteractive(value);
    },
    [bridge],
  );

  useEffect(() => {
    const shown = new Set<string>();
    const changed = new Set<string>();
    let active = true;

    const show = (notification: ScreenNotification) => {
      const { id } = notification;
      shown.add(id);
      toast.custom(
        () => (
          <MeetingCard
            notification={notification}
            onAction={(action) => void bridge.act({ id, action })}
          />
        ),
        { id, duration: Number.POSITIVE_INFINITY, dismissible: false },
      );
    };
    const remove = (id: string) => {
      shown.delete(id);
      toast.dismiss(id);
      setInteractive(false);
    };

    const unsubscribe = bridge.onEvent((event) => {
      if (event.type === "upsert") {
        changed.add(event.notification.id);
        show(event.notification);
      } else {
        changed.add(event.id);
        remove(event.id);
      }
    });
    void bridge.ready().then((notifications) => {
      if (!active) return;
      // The newest toast sits on top, so add the list backwards: main's first card ends up on top.
      for (const notification of [...notifications].reverse())
        if (!changed.has(notification.id)) show(notification);
    });

    return () => {
      active = false;
      unsubscribe();
      for (const id of shown) toast.dismiss(id);
      setInteractive(false);
    };
  }, [bridge, setInteractive]);

  return (
    <div
      onPointerEnter={() => setInteractive(true)}
      onPointerMove={() => setInteractive(true)}
      onPointerLeave={() => setInteractive(false)}
    >
      <ThemedToaster position="top-right" expand visibleToasts={3} offset={24} mobileOffset={24} />
    </div>
  );
}

function MeetingCard({
  notification,
  onAction,
}: {
  notification: MeetingNotification;
  onAction: (action: ScreenNotificationAction) => void;
}) {
  const { payload } = notification;
  const now = useNow(true, 15_000);
  const timing = meetingTiming(payload, now);
  const started = timing.phase === "started";
  const can = (action: ScreenNotificationAction) => notification.actions.includes(action);
  const meta = [timing.range, payload.calendarName].filter(Boolean).join(" · ");
  return (
    <div role="status" className="flex w-full min-w-0 items-start gap-3">
      <span className="flex h-5 shrink-0 items-center">
        <CalendarColorDot
          color={payload.color}
          className={cn(started && "ring-3 ring-(--calendar-color)/25")}
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p
          className="truncate text-sm font-medium max-sm:wrap-anywhere max-sm:whitespace-normal"
          title={payload.title}
        >
          {payload.title}
        </p>
        <p className="truncate text-sm text-muted-foreground max-sm:wrap-anywhere max-sm:whitespace-normal">
          <span className={cn(started && "font-medium text-primary")}>{timing.relative}</span>
          {meta && ` · ${meta}`}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 max-sm:-mr-8">
          {payload.joinable && can("join") && (
            <Button type="button" size="sm" onClick={() => onAction("join")}>
              <Video aria-hidden="true" />
              Join
            </Button>
          )}
          {can("open") && (
            <Button type="button" size="sm" variant="outline" onClick={() => onAction("open")}>
              Open
            </Button>
          )}
          {can("snooze") && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onAction("snooze")}>
              Snooze
            </Button>
          )}
        </div>
      </div>
      {can("dismiss") && (
        <div className="absolute top-2 right-2 flex">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Dismiss"
                onClick={() => onAction("dismiss")}
              >
                <X aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            {/* The card sits against the screen's right edge, so the tooltip opens inward, over the
              card. Sonner's list has z-index 999999999; the tooltip's later portal wins the tie. */}
            <TooltipContent side="left" variant="notification">
              Dismiss
            </TooltipContent>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
