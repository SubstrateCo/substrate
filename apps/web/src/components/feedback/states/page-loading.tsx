import { LoadingState } from "@/components/feedback/states/loading-state";
import { Skeleton } from "@/components/ui/skeleton";

export function PageLoading() {
  return (
    <main className="flex min-h-(--app-height) justify-center max-md:bg-surface max-md:pt-safe-4 md:items-center md:p-6">
      <div className="w-full max-w-lg space-y-6 max-md:px-4 md:rounded-xl md:border md:bg-card md:p-6">
        <div className="h-6 w-1/2">
          <Skeleton aria-hidden="true" />
        </div>
        <LoadingState label="Loading your workspace" />
      </div>
    </main>
  );
}
