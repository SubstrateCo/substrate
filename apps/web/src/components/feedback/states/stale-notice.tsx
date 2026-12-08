import { RetryLink } from "./retry-link";

export function StaleNotice({ title, onRetry }: { title: string; onRetry?: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
    >
      <span>{title}</span>
      {onRetry && <RetryLink onRetry={onRetry} />}
    </div>
  );
}
