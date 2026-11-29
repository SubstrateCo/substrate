import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useInstallOffer } from "@/hooks/use-install-offer";
import { isMobileBrowser } from "@/lib/desktop/installer";
import { promptInstall, showsInstallNotice } from "@/lib/pwa/install";
import { Share, X } from "lucide-react";
import { toast } from "sonner";

const toastId = "install-app";
const dismissedKey = "substrate:install-guide-dismissed";

function InstallNotice({
  title,
  children,
  action,
  onClose,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="flex w-full min-w-0 items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pr-6">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{children}</p>
        {action && <div className="mt-3 flex gap-2">{action}</div>}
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

/**
 * Asks people on phones to install the app until they close the notice or choose Install. On
 * iPhone and iPad it explains the Home Screen step; elsewhere it opens the browser's dialog.
 */
export function InstallAppNotice() {
  const offer = useInstallOffer();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissedKey) !== null);
  const show = !dismissed && showsInstallNotice(offer, isMobileBrowser(navigator));

  useEffect(() => {
    if (!show) return;
    const dismiss = () => {
      localStorage.setItem(dismissedKey, new Date().toISOString());
      setDismissed(true);
    };
    const close = () => toast.dismiss(toastId);
    // Sonner reports dismissals from code too. Only the person's own close, by button or swipe,
    // hides the notice for good.
    let leaving = false;
    toast.custom(
      () =>
        offer === "apple-guide" ? (
          <InstallNotice title="Add Substrate to your Home Screen" onClose={close}>
            Tap <Share aria-label="Share" className="inline size-4 align-text-bottom" />, then Add
            to Home Screen. Substrate then opens full screen and can send you notifications.
          </InstallNotice>
        ) : (
          <InstallNotice
            title="Install Substrate"
            onClose={close}
            action={
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  // The browser's dialog asks next. Declining it must not bring this back.
                  dismiss();
                  void promptInstall();
                }}
              >
                Install
              </Button>
            }
          >
            Add Substrate to your home screen. It opens full screen and can send you notifications.
          </InstallNotice>
        ),
      {
        id: toastId,
        duration: Number.POSITIVE_INFINITY,
        onDismiss: () => {
          if (!leaving) dismiss();
        },
      },
    );
    return () => {
      leaving = true;
      toast.dismiss(toastId);
    };
  }, [show, offer]);

  return null;
}
