import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { emphasisVariants } from "@/components/layout/emphasis";
import { Button } from "@/components/ui/button";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Image } from "@/components/ui/image";
import { Spinner } from "@/components/ui/spinner";
import { useMediaQuery } from "@/hooks/use-media-query";
import { initials } from "@/lib/people/initials";
import { cn } from "cn";
import { ChevronDown } from "lucide-react";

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
  const mobile = useMediaQuery("(max-width: 767px)");
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        variant={mobile ? "outline" : "workspace"}
        size={mobile ? "selection" : "icon-lg"}
        className={cn("relative", mobile && "w-full min-w-0 justify-start")}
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
        {mobile && (
          <>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate">{name}</span>
              <span className="block text-xs text-muted-foreground">Switch workspace</span>
            </span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
          </>
        )}
        {hasOtherAttention && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-rail"
          />
        )}
      </Button>
    </DropdownMenuTrigger>
  );
  if (mobile) return trigger;
  return (
    <ActionTooltip
      label={
        <>
          {name}
          {hasOtherAttention && " · Unread activity in other workspaces"}
        </>
      }
      side="right"
    >
      {trigger}
    </ActionTooltip>
  );
}
