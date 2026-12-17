import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedLoading } from "@/hooks/timing/use-delayed-loading";
import { cn } from "cn";

export function LoadingState({
  label,
  variant = "list",
  rows = 3,
}: {
  label: string;
  variant?: "list" | "compact" | "messages" | "table" | "inline";
  rows?: number;
}) {
  const showLoading = useDelayedLoading(true);
  if (variant === "inline")
    return (
      <div role="status" aria-label={label} className={cn("text-sm", !showLoading && "invisible")}>
        <span className="sr-only">{label}</span>
        <SkeletonText width="16rem" />
      </div>
    );
  return (
    <div role="status" aria-label={label} className={cn("min-w-0", !showLoading && "invisible")}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={variant === "messages" ? "space-y-5" : "space-y-2"}>
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className={cn(
              "flex gap-3",
              variant === "messages" ? "items-start" : "items-center",
              variant === "list" && "px-3 py-3",
              variant === "compact" && "p-2",
              variant === "table" && "border-b px-3 py-4",
            )}
          >
            {variant !== "table" && (
              <div className={cn("shrink-0", variant === "compact" ? "size-7" : "size-9")}>
                <Skeleton />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <div className={cn("h-3", index % 2 === 0 ? "w-2/5" : "w-1/3")}>
                <Skeleton />
              </div>
              {variant !== "compact" && (
                <div className="h-3 w-3/4">
                  <Skeleton />
                </div>
              )}
              {variant === "messages" && (
                <div className="h-3 w-1/2">
                  <Skeleton />
                </div>
              )}
            </div>
            {(variant === "list" || variant === "table") && (
              <div className="h-7 w-16 shrink-0">
                <Skeleton />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
