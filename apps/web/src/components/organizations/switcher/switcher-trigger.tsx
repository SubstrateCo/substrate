import { emphasisVariants } from "@/components/layout/emphasis";
import { Button } from "@/components/ui/button";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Image } from "@/components/ui/image";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { initials } from "@/lib/people/initials";
import { cn } from "cn";

export function SwitcherTrigger({
  name,
  logo,
  pending,
  hasOtherAttention,
}: {
  name: string;
  logo?: string | null;
  pending: boolean;
  hasOtherAttention: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuTrigger asChild>
          <Button
            variant="workspace"
            size="icon-lg"
            className="relative"
            aria-label={`Switch workspace, current: ${name}${hasOtherAttention ? ", unread activity in other workspaces" : ""}`}
            disabled={pending}
            aria-busy={pending}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex size-6 items-center justify-center overflow-hidden rounded-md text-xs",
                emphasisVariants({ reason: "initials" }),
              )}
            >
              {pending ? (
                <Spinner aria-hidden="true" role="presentation" />
              ) : (
                <Image src={logo} className="size-full object-contain" fallback={initials(name)} />
              )}
            </span>
            {hasOtherAttention && (
              <span
                aria-hidden="true"
                className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-rail"
              />
            )}
          </Button>
        </DropdownMenuTrigger>
      </TooltipTrigger>
      <TooltipContent side="right">
        {name}
        {hasOtherAttention && " · Unread activity in other workspaces"}
      </TooltipContent>
    </Tooltip>
  );
}
