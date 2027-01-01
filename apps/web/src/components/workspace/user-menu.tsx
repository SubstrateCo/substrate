import type { PresenceState } from "@substrate/contracts/presence";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { ButtonContent } from "@/components/feedback/actions/button-content";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  availabilityChange,
  availabilityChoice,
  availabilityChoiceSchema,
} from "@/components/presence/availability";
import { PresenceIndicator } from "@/components/presence/presence-indicator";
import { ThemeControl } from "@/components/theme/theme-control";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useInstallOffer } from "@/hooks/browser/use-install-offer";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { initials } from "@/lib/people/initials";
import { promptInstall } from "@/lib/pwa/install";
import {
  presencePreferencesOptions,
  useUpdatePresencePreferences,
} from "@/queries/presence/preferences";
import { Building2, Download, Settings } from "lucide-react";

function moveFocusWithArrows(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target)) return;
  if (!event.target.closest("[data-user-menu-navigation]")) return;
  // A roving group (theme) exposes one stop; the rest have tabindex -1.
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "[data-user-menu-navigation] button:not([tabindex='-1']):not(:disabled):not([aria-disabled='true']), [data-user-menu-navigation] a[href]:not([aria-disabled='true'])",
    ),
  ];
  const current = stops.findIndex((stop) => stop === document.activeElement);
  if (current < 0) return;
  event.preventDefault();
  stops[(current + step + stops.length) % stops.length]?.focus();
}

export function UserMenu({
  name,
  image,
  organizationId,
  showOrganizationSettings,
  organizationName,
  presence,
}: {
  name: string;
  image?: string | null;
  organizationId?: string | null;
  showOrganizationSettings: boolean;
  organizationName?: string;
  presence?: PresenceState | "unknown";
}) {
  const [open, setOpen] = useState(false);
  const openedOnHover = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelClose = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  };
  const openOnHover = () => {
    cancelClose();
    openedOnHover.current = true;
    setOpen(true);
  };
  const closeAfterHover = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 200);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const desktop = useMinWidth("md");
  const installOffer = useInstallOffer();
  const avatar = (
    <span data-slot="avatar-presence" className="relative block size-full">
      <Avatar variant="user" size="fill">
        <AvatarImage src={image ?? undefined} alt="" />
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      {presence && <PresenceIndicator state={presence} />}
    </span>
  );
  const close = () => {
    cancelClose();
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        cancelClose();
        openedOnHover.current = false;
        setOpen(value);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-touch"
          aria-label={`Signed in as ${name}`}
          onPointerEnter={(event) => {
            if (desktop && event.pointerType === "mouse") openOnHover();
          }}
          onPointerLeave={(event) => {
            if (desktop && event.pointerType === "mouse") closeAfterHover();
          }}
        >
          <span className="size-7">{avatar}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="User actions"
        side={desktop ? "right" : "top"}
        align="end"
        sideOffset={12}
        variant="menu"
        onKeyDown={moveFocusWithArrows}
        onPointerEnter={cancelClose}
        onPointerLeave={(event) => {
          const interacting =
            event.currentTarget.contains(document.activeElement) ||
            event.currentTarget.querySelector('[aria-expanded="true"]');
          if (desktop && event.pointerType === "mouse" && !interacting) {
            closeAfterHover();
          }
        }}
        onOpenAutoFocus={(event) => {
          if (openedOnHover.current) event.preventDefault();
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5 p-2">
          <div className="size-8 shrink-0">{avatar}</div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{name}</p>
            {organizationName && (
              <p className="truncate text-xs text-muted-foreground">{organizationName}</p>
            )}
          </div>
        </div>
        <Separator />
        {organizationId && showOrganizationSettings && (
          <>
            <PresenceControls organizationId={organizationId} />
            <Separator />
          </>
        )}
        <div data-user-menu-navigation="" className="flex flex-col [&_svg]:text-muted-foreground">
          <Button variant="ghost" asChild>
            <Link to="/settings/user" onClick={close}>
              <ButtonContent>
                <Settings aria-hidden="true" />
                User settings
              </ButtonContent>
            </Link>
          </Button>
          {showOrganizationSettings && (
            <Button variant="ghost" asChild>
              <Link to="/settings/organization" onClick={close}>
                <ButtonContent>
                  <Building2 aria-hidden="true" />
                  Organization settings
                </ButtonContent>
              </Link>
            </Button>
          )}
          {installOffer === "prompt" && (
            <Button
              variant="ghost"
              onClick={() => {
                close();
                void promptInstall();
              }}
            >
              <ButtonContent>
                <Download aria-hidden="true" />
                Install app
              </ButtonContent>
            </Button>
          )}
        </div>
        <Separator />
        <div
          data-user-menu-navigation=""
          className="flex items-center justify-between gap-2 py-1 pr-1 pl-2"
        >
          <span className="text-sm text-muted-foreground">Theme</span>
          <ThemeControl iconOnly />
        </div>
        <Separator />
        <div
          data-user-menu-navigation=""
          className="[&_button]:w-full [&_button]:justify-start [&_svg]:text-muted-foreground"
        >
          <SignOutButton />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function PresenceControls({ organizationId }: { organizationId: string }) {
  const preferences = useQuery(presencePreferencesOptions(organizationId));
  const update = useUpdatePresencePreferences(organizationId);
  return (
    <div data-user-menu-navigation="">
      <div className="flex items-center justify-between gap-2 py-1 pr-1 pl-2">
        <span className="text-sm text-muted-foreground">Availability</span>
        {preferences.data ? (
          <Select
            value={availabilityChoice(preferences.data)}
            disabled={update.isPending}
            onValueChange={(value) =>
              update.mutate(availabilityChange(availabilityChoiceSchema.parse(value)))
            }
          >
            <SelectTrigger aria-label="Availability" variant="ghost" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="automatic">Automatic</SelectItem>
              <SelectItem value="hour">Away for 1 hour</SelectItem>
              <SelectItem value="today">Away for today</SelectItem>
              <SelectItem value="away">Away until cleared</SelectItem>
              <SelectItem value="offline">Appear offline</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <p role="status" className="text-xs text-muted-foreground">
            {preferences.isError ? "Unavailable" : "Loading…"}
          </p>
        )}
      </div>
      <FormMessage error={update.error} errorDescription="Could not save availability." />
    </div>
  );
}
