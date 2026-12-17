import { Button } from "@/components/ui/button";

export function RetryLink({ onRetry }: { onRetry: () => void }) {
  return (
    <span className="-mx-2 inline-flex shrink-0">
      <Button type="button" variant="link" size="xs" onClick={onRetry}>
        Try again
      </Button>
    </span>
  );
}
