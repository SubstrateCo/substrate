import { AuthFrame } from "../../auth/auth-frame";
import { NonWorkspaceLayout } from "../../theme/non-workspace-layout";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

export function ErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <NonWorkspaceLayout>
      <AuthFrame
        title="Something went wrong"
        description={<span role="alert">We couldn’t load this page. Please try again.</span>}
      >
        <div className="grid min-w-0 grid-cols-1">
          <Button type="button" size="lg" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Try again
          </Button>
        </div>
      </AuthFrame>
    </NonWorkspaceLayout>
  );
}
