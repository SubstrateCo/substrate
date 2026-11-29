import { Button } from "@/components/ui/button";
import { useInstallOffer } from "@/hooks/use-install-offer";
import { promptInstall } from "@/lib/pwa/install";
import { Download } from "lucide-react";

/** Opens the browser's install dialog where the browser offers one. */
export function InstallAppButton({ onClick }: { onClick?: () => void }) {
  if (useInstallOffer() !== "prompt") return null;
  return (
    <Button
      variant="ghost"
      className="w-full justify-start"
      onClick={() => {
        onClick?.();
        void promptInstall();
      }}
    >
      <Download aria-hidden="true" />
      Install app
    </Button>
  );
}
