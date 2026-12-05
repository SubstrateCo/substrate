import { PendingButton } from "@/components/feedback/actions/pending-button";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Button } from "@/components/ui/button";
import { ArrowUpRight } from "lucide-react";

/** The account's own notice while the owner finishes reconnecting it in the browser. */
export function ReconnectBrowserNotice({
  provider,
  pending,
  onRetry,
  onCancel,
}: {
  provider: string;
  pending: boolean;
  onRetry: () => void;
  onCancel: () => void;
}) {
  return (
    <InlineNotice
      icon={ArrowUpRight}
      action={
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <PendingButton variant="outline" size="sm" pending={pending} onClick={onRetry}>
            Open browser again
          </PendingButton>
        </div>
      }
    >
      {`Continue in your browser. Choose your ${provider} account and allow access to your calendars, then return here.`}
    </InlineNotice>
  );
}
