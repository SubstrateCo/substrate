import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useInstallOffer } from "@/hooks/use-install-offer";
import { Share, X } from "lucide-react";
import { toast } from "sonner";

const toastId = "install-app";
const dismissedKey = "substrate:install-guide-dismissed";

function AppleInstallGuide({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex w-full min-w-0 items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pr-6">
        <p className="text-sm font-medium">Add Substrate to your Home Screen</p>
        <p className="text-sm text-muted-foreground">
          Tap <Share aria-label="Share" className="inline size-4 align-text-bottom" />, then Add to
          Home Screen. Substrate then opens full screen and can send you notifications.
        </p>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="absolute top-2 right-2"
            aria-label="Close"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Close</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** Explains the Home Screen step on iPhone and iPad until the person closes it. */
export function InstallAppNotice() {
  const offer = useInstallOffer();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissedKey) !== null);
  const show = offer === "apple-guide" && !dismissed;

  useEffect(() => {
    if (!show) return;
    // Sonner reports dismissals from code too. Only the person's own close, by button or swipe,
    // hides the guide for good.
    let leaving = false;
    toast.custom(() => <AppleInstallGuide onClose={() => toast.dismiss(toastId)} />, {
      id: toastId,
      duration: Number.POSITIVE_INFINITY,
      onDismiss: () => {
        if (leaving) return;
        localStorage.setItem(dismissedKey, new Date().toISOString());
        setDismissed(true);
      },
    });
    return () => {
      leaving = true;
      toast.dismiss(toastId);
    };
  }, [show]);

  return null;
}
