import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isDesktop } from "@/lib/desktop/bridges";
import { preferences, usePreference } from "@/lib/device-preferences";
import { shouldOfferPush } from "@/lib/push/prompt";
import { pushStateOptions, useSetPush } from "@/queries/notifications/push";
import { toast } from "sonner";

export function EnableNotificationsPrompt({ userId }: { userId: string }) {
  const preference = preferences.pushPromptDismissed(userId);
  const dismissed = usePreference(preference);
  const environment = {
    desktop: isDesktop(),
    standalone: matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches,
    dismissed,
  };
  const push = useQuery({
    ...pushStateOptions(userId),
    enabled: shouldOfferPush({ ...environment, state: "off" }),
  });
  const setPush = useSetPush(userId);
  const dismiss = () => preference.write(true);
  const open = shouldOfferPush({ ...environment, state: push.data?.state });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !setPush.isPending) dismiss();
      }}
    >
      <DialogContent showCloseButton={!setPush.isPending}>
        <DialogHeader>
          <DialogTitle>Enable notifications</DialogTitle>
          <DialogDescription>
            Get alerts even when Substrate is closed. Depending on your preview settings, names and
            message text may appear on your lock screen.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={setPush.isPending} onClick={dismiss}>
            Not now
          </Button>
          <Button
            disabled={setPush.isPending}
            onClick={() => {
              const publicKey = push.data?.publicKey;
              if (!publicKey) return;
              setPush.mutate(
                { enabled: true, publicKey },
                {
                  onSuccess: dismiss,
                  onError: () =>
                    toast.error("We couldn’t enable notifications. Try again or use Settings."),
                },
              );
            }}
          >
            {setPush.isPending ? "Enabling…" : "Enable notifications"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
