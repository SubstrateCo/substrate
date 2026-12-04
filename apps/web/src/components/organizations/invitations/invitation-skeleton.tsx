import { SkeletonPropertyRows, SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Skeleton } from "@/components/ui/skeleton";

export function InvitationSkeleton() {
  return (
    <>
      <div className="flex h-lh items-center">
        <SkeletonText width="70%" />
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
        <SkeletonPropertyRows count={3} />
      </div>
      <Skeleton className="h-7 w-24" />
    </>
  );
}
