import type { ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { useInstallOffer } from "@/hooks/browser/use-install-offer";
import { usePersistentToast } from "@/hooks/feedback/use-persistent-toast";
import { isMobileBrowser } from "@/lib/browser/platform";
import { preferences, usePreference } from "@/lib/device-preferences";
import { promptInstall, showsInstallNotice } from "@/lib/pwa/install";
import { Share, X } from "lucide-react";
import { toast } from "sonner";

const toastId = "install-app";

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
      <div className="absolute top-2 right-2 flex">
        <IconAction label="Close" type="button" size="icon-xs" onClick={onClose}>
          <X aria-hidden="true" />
        </IconAction>
      </div>
    </div>
  );
}

/**
 * Asks people on phones to install the app until they close the notice or choose Install. On
 * iPhone and iPad it explains the Home Screen step; elsewhere it opens the browser's dialog.
 */
export function InstallAppNotice() {
  const offer = useInstallOffer();
  const dismissed = usePreference(preferences.installGuideDismissed) !== undefined;
  const show = !dismissed && showsInstallNotice(offer, isMobileBrowser(navigator));
  const dismiss = () => preferences.installGuideDismissed.write(new Date().toISOString());
  const close = () => toast.dismiss(toastId);

  const notice =
    offer === "apple-guide" ? (
      <InstallNotice title="Add Substrate to your Home Screen" onClose={close}>
        Tap <Share aria-label="Share" className="inline size-4 align-text-bottom" />, then Add to
        Home Screen. Substrate then opens full screen and can send you notifications.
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
    );

  // Only the person's own close, by button or swipe, hides the notice for good.
  usePersistentToast(toastId, show ? notice : null, dismiss);

  return null;
}
