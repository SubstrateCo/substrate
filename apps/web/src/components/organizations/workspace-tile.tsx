import { initials } from "@substrate/contracts/people/initials";

import { emphasisVariants } from "@/components/layout/emphasis";
import { Image } from "@/components/ui/image";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "cn";

export function WorkspaceTile({
  name,
  logo,
  opening = false,
}: {
  name?: string;
  logo?: string | null;
  opening?: boolean;
}) {
  if (name === undefined)
    return (
      <span className="size-8 shrink-0 overflow-hidden rounded-lg">
        <Skeleton className="size-full" />
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg border bg-surface text-xs text-foreground shadow-surface",
        emphasisVariants({ reason: "initials" }),
      )}
    >
      {opening ? (
        <Spinner aria-hidden="true" role="presentation" />
      ) : (
        <Image
          src={logo}
          className="size-full rounded-lg object-contain"
          fallback={initials(name)}
        />
      )}
    </span>
  );
}
