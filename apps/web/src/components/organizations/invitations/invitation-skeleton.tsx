import { SkeletonText } from "@/components/feedback/skeleton-text";
import { Skeleton } from "@/components/ui/skeleton";

export function InvitationSkeleton() {
  return (
    <>
      <div className="flex h-lh items-center">
        <SkeletonText width="70%" />
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="col-span-3 grid grid-cols-subgrid">
            <div className="flex h-lh items-center">
              <SkeletonText />
            </div>
            <div className="col-span-2 flex h-lh items-center">
              <SkeletonText width="70%" />
            </div>
          </div>
        ))}
      </div>
      <Skeleton className="h-7 w-24" />
    </>
  );
}
