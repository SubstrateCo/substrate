import type {
  DesktopUpdatesAPI,
  DesktopUpdateStatus,
} from "@substrate/contracts/desktop/updates-ipc";

import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { ReleaseNotesSetting } from "./release-notes";
import {
  updateNoticeContent,
  updateRailLabel,
  useDesktopUpdates,
  useDesktopUpdatesRead,
  type UpdateNoticeAction,
} from "./update-status";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsCard, SettingsSection, SettingsRow } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { usePersistentToast } from "@/hooks/feedback/use-persistent-toast";
import { updatesBridge } from "@/lib/desktop/bridges";
import { useDesktopUpdateCommand, type DesktopUpdateCommand } from "@/queries/desktop/mutations";
import { ArrowUpRight, CircleAlert, CircleArrowUp, X } from "lucide-react";
import { toast } from "sonner";

const toastId = "desktop-update";
const commands: Record<UpdateNoticeAction, DesktopUpdateCommand> = {
  install: "install",
  download: "download",
  retry: "check",
};

export function DesktopUpdateNotice() {
  const bridge = updatesBridge();
  if (!bridge) return null;
  return <UpdateNoticeToast bridge={bridge} />;
}

function UpdateNoticeToast({ bridge }: { bridge: DesktopUpdatesAPI }) {
  const status = useDesktopUpdates(bridge);
  const { pending, run } = useDesktopUpdateCommand(bridge);
  const [dismissedKey, setDismissedKey] = useState<string>();
  const content = status && updateNoticeContent(status);
  const shown = content && content.key !== dismissedKey ? content : null;
  usePersistentToast(
    toastId,
    shown ? (
      <div className="flex w-full min-w-0 items-start gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-inset">
          {shown.tone === "error" ? (
            <CircleAlert aria-hidden="true" className="size-4 text-destructive" />
          ) : (
            <CircleArrowUp aria-hidden="true" className="size-4 text-muted-foreground" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-sm leading-5 font-medium wrap-anywhere">{shown.title}</p>
          <p className="text-sm leading-5 wrap-anywhere text-muted-foreground">
            {shown.description}
          </p>
          {shown.progress !== undefined && (
            <div className="mt-2 flex flex-col gap-2">
              <Progress value={shown.progress} aria-label="Downloading update" />
              <span className="text-xs text-muted-foreground tabular-nums">{shown.progress}%</span>
            </div>
          )}
          {shown.action && (
            <div className="mt-3 flex gap-2">
              <PendingButton
                type="button"
                size="sm"
                variant={shown.tone === "error" ? "outline" : "default"}
                pending={pending}
                onClick={() => {
                  if (shown.action) run(commands[shown.action.kind]);
                }}
              >
                {shown.action.label}
              </PendingButton>
            </div>
          )}
        </div>
        <div className="absolute top-2 right-2 flex">
          <IconAction
            label="Dismiss update"
            type="button"
            size="icon-xs"
            onClick={() => toast.dismiss(toastId)}
          >
            <X aria-hidden="true" />
          </IconAction>
        </div>
      </div>
    ) : null,
    () => {
      if (shown) setDismissedKey(shown.key);
    },
  );
  if (status?.state.status !== "installing") return null;
  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Restarting to update</DialogTitle>
          <DialogDescription>
            Substrate will close and reopen with version {status.state.version}.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div role="status" className="flex items-center gap-3 text-muted-foreground">
            <Spinner aria-hidden="true" />
            <span>Stopping agents and background services safely…</span>
          </div>
          <p className="text-sm text-muted-foreground">
            This can take a moment. You don’t need to click Update again.
          </p>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function DesktopUpdateRail() {
  const status = useDesktopUpdates(updatesBridge());
  const label = status && updateRailLabel(status);
  if (!label) return null;
  return (
    <ActionTooltip label={label} side="right">
      <Button variant="rail" size="icon" asChild>
        <Link
          to="/settings/user/preferences"
          hash="updates"
          aria-label={label}
          className="relative"
        >
          <CircleArrowUp aria-hidden="true" className="size-4" />
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-warning ring-1 ring-rail"
          />
        </Link>
      </Button>
    </ActionTooltip>
  );
}

export function DesktopUpdateSettings() {
  const bridge = updatesBridge();
  const status = useDesktopUpdates(bridge);
  const read = useDesktopUpdatesRead(bridge);
  if (!bridge || status?.install === "unavailable") return null;

  return (
    <div id="updates" tabIndex={-1} className="scroll-mt-6">
      <SettingsSection title="Updates">
        <SettingsCard divided>
          {read.error && !status && (
            <ErrorState
              variant="compact"
              title="Couldn’t read update status"
              onRetry={read.retry}
            />
          )}
          {status && (
            <SettingsRow
              label={`Substrate ${status.appVersion}`}
              description={
                <span role="status">
                  {read.error
                    ? "Couldn’t refresh update status. Showing the last known status."
                    : updateDescription(status)}
                </span>
              }
              control={
                <>
                  {read.error && (
                    <Button variant="outline" onClick={read.retry}>
                      Try again
                    </Button>
                  )}
                  <UpdateControl bridge={bridge} status={status} />
                </>
              }
            />
          )}
          {!read.error && !status && <p role="status">Reading update status.</p>}
          <ReleaseNotesSetting />
        </SettingsCard>
      </SettingsSection>
    </div>
  );
}

/** Also available before sign-in and while ordinary application work is blocked. */
export function DesktopUpdateRecovery({ children }: { children: ReactNode }) {
  const bridge = updatesBridge();
  const status = useDesktopUpdates(bridge);
  const read = useDesktopUpdatesRead(bridge);
  let description = "Reading update status…";
  if (bridge && status) {
    description = updateDescription(status) ?? "Check for a current Substrate release.";
    if (status.install === "unavailable")
      description =
        "Automatic updates aren’t available. Install the latest Substrate release, then reopen the app.";
    else if (status.state.status === "ready")
      description = `Version ${status.state.version} is ready to install.`;
  }
  if (read.error) description = "Couldn’t read update status. Try again.";
  return (
    <>
      <DialogBody>
        <p role="status" className="text-sm text-muted-foreground">
          {description}
        </p>
      </DialogBody>
      <DialogFooter>
        {children}
        {bridge && read.error && (
          <Button variant="outline" onClick={read.retry}>
            Try again
          </Button>
        )}
        {bridge && status && status.install !== "unavailable" && (
          <UpdateControl bridge={bridge} status={status} />
        )}
      </DialogFooter>
    </>
  );
}

function updateDescription({ install, state }: DesktopUpdateStatus) {
  switch (state.status) {
    case "checking":
      return "Checking for updates";
    case "current":
      return "You’re up to date.";
    case "available":
      return install === "manual"
        ? `Version ${state.version} is available. Download it and replace the app in Applications.`
        : `Version ${state.version} is available.`;
    case "downloading":
      return `Downloading version ${state.version} (${Math.floor(state.percent)}%).`;
    case "ready":
      return `Version ${state.version} is ready. Restart Substrate to install it.`;
    case "installing":
      return `Stopping background work before installing version ${state.version}. Substrate will reopen automatically.`;
    case "error":
      return "Couldn’t finish the update. Try again, or close and reopen Substrate.";
    case "idle":
      break;
  }
}

function UpdateControl({
  bridge,
  status: { install, state },
}: {
  bridge: DesktopUpdatesAPI;
  status: DesktopUpdateStatus;
}) {
  const { pending, run } = useDesktopUpdateCommand(bridge);
  if (state.status === "installing") return <PendingButton pending>Restarting…</PendingButton>;
  if (state.status === "ready" && install === "automatic")
    return (
      <PendingButton pending={pending} onClick={() => run("install")}>
        Restart to update
      </PendingButton>
    );
  if (state.status === "available" && install === "manual")
    return (
      <Button disabled={pending} onClick={() => run("download")}>
        <ArrowUpRight aria-hidden="true" />
        Download
      </Button>
    );
  return (
    <PendingButton
      variant="outline"
      pending={pending || state.status === "checking"}
      disabled={state.status === "downloading"}
      onClick={() => run("check")}
    >
      Check for updates
    </PendingButton>
  );
}
