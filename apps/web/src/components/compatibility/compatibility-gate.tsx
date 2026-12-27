import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { compatibility } from "@/api/compatibility/client";
import { DesktopUpdateRecovery } from "@/components/desktop-updates/desktop-updates";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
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
import { usePersistentToast } from "@/hooks/feedback/use-persistent-toast";
import { isDesktop } from "@/lib/desktop/bridges";
import { messageDraftText, registerDraftConfirmation } from "@/lib/navigation/unsaved-drafts";
import { browserUpdates, updateBrowser } from "@/lib/push/register";
import { toast } from "sonner";

export function DraftUpdateConsent() {
  const [asking, setAsking] = useState<readonly string[] | null>(null);
  const resolve = useRef<((discard: boolean) => void) | undefined>(undefined);
  useEffect(
    () =>
      registerDraftConfirmation(
        (names) =>
          new Promise<boolean>((answer) => {
            resolve.current?.(false);
            resolve.current = answer;
            setAsking(names);
          }),
      ),
    [],
  );
  const settle = (discard: boolean) => {
    resolve.current?.(discard);
    resolve.current = undefined;
    setAsking(null);
  };
  return asking ? (
    <ConfirmDialog
      title="Discard unsaved drafts?"
      description="The drafts listed below will be lost. Copy the message drafts you need before you continue."
      confirmLabel="Discard drafts and continue"
      cancelLabel="Keep drafts"
      destructive
      onConfirm={() => settle(true)}
      onClose={() => settle(false)}
    >
      <ul className="list-disc space-y-1 pl-4 text-sm">
        {asking.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        Copy only includes message drafts loaded in this workspace.
      </p>
      <CopyMessageDrafts />
    </ConfirmDialog>
  ) : null;
}

function CopyMessageDrafts() {
  return (
    <Button
      variant="ghost"
      onClick={() => {
        const text = messageDraftText();
        if (!text) {
          toast.info("There are no message drafts to copy.");
          return;
        }
        void navigator.clipboard.writeText(text).then(
          () => toast.success("Message drafts copied."),
          () => toast.error("Couldn’t copy drafts. Keep this page open and try again."),
        );
      }}
    >
      Copy message drafts
    </Button>
  );
}

/** Runtime blocking changes interaction, not the lifetime of the router or its draft stores. */
export function CompatibilityGate({
  children,
  controller = compatibility,
  desktopUnavailable = false,
}: {
  children: ReactNode;
  controller?: Pick<typeof compatibility, "subscribe" | "getSnapshot" | "check">;
  desktopUnavailable?: boolean;
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const update = useSyncExternalStore(browserUpdates.subscribe, browserUpdates.getSnapshot);
  const [checking, setChecking] = useState(false);
  const blocked =
    desktopUnavailable || state.status === "incompatible" || state.status === "unavailable";
  const incompatible = state.status === "incompatible";
  let title = "Couldn’t connect to Substrate";
  let description = "Check your connection and try again. Your workspace will stay open.";
  if (incompatible) title = "Update Substrate to continue";
  if (incompatible) description = "Install the latest version to keep using your workspace.";
  if (desktopUnavailable) {
    title = "Desktop safety checks are unavailable";
    description = "Restart or update the desktop app before opening your workspace.";
  }
  let updateDescription = "Load the current app version to continue.";
  if (update === "unavailable")
    updateDescription = "No newer app loaded. Try again when a new release is available.";
  else if (update === "ready") updateDescription = "A new app version is ready.";
  usePersistentToast(
    "browser-update",
    !isDesktop() && !blocked && update === "ready" ? (
      <div className="space-y-3">
        <p className="text-sm">A new Substrate version is ready.</p>
        <Button
          size="sm"
          onClick={() =>
            void updateBrowser().catch(() => toast.error("Couldn’t update. Try again."))
          }
        >
          Update and reload
        </Button>
      </div>
    ) : null,
    () => {},
  );
  const recoveryActions = !desktopUnavailable && (
    <Button
      variant="outline"
      disabled={checking}
      onClick={() => {
        setChecking(true);
        void controller.check(true).finally(() => setChecking(false));
      }}
    >
      {checking ? "Checking…" : "Check again"}
    </Button>
  );
  return (
    <div className="relative h-full">
      <div inert={blocked} aria-hidden={blocked || undefined} className="h-full">
        {children}
      </div>
      {blocked && (
        <Dialog open>
          <DialogContent
            showCloseButton={false}
            onEscapeKeyDown={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            {incompatible && !desktopUnavailable && isDesktop() ? (
              <DesktopUpdateRecovery>{recoveryActions}</DesktopUpdateRecovery>
            ) : (
              <>
                {incompatible && !desktopUnavailable && (
                  <DialogBody>
                    <p role="status" className="text-sm text-muted-foreground">
                      {updateDescription}
                    </p>
                  </DialogBody>
                )}
                {!desktopUnavailable && (
                  <DialogFooter>
                    {recoveryActions}
                    {incompatible && (
                      <Button
                        disabled={update === "updating"}
                        onClick={() =>
                          void updateBrowser().catch(() =>
                            toast.error("Couldn’t update. Keep this page open and try again."),
                          )
                        }
                      >
                        {update === "updating" ? "Updating…" : "Update and reload"}
                      </Button>
                    )}
                  </DialogFooter>
                )}
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
