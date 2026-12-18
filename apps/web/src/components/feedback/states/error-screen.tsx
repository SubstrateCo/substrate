import { StatusScreen } from "./status-screen";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

export function ErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <StatusScreen
      title="Something went wrong"
      description={<span role="alert">We couldn’t load this page. Please try again.</span>}
      action={
        <Button type="button" size="lg" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          Try again
        </Button>
      }
    />
  );
}
