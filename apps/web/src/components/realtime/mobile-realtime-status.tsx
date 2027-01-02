import { useContext } from "react";

import { RealtimeMessageContext } from "@/components/realtime/realtime-container-context";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { WifiOff } from "lucide-react";

export function MobileRealtimeStatus() {
  const message = useContext(RealtimeMessageContext);
  const desktop = useMinWidth("md");
  if (desktop || message === undefined) return null;
  return (
    <div data-slot="mobile-realtime-status" className="size-7 shrink-0 md:hidden">
      <span role="status" className="sr-only">
        {message}
      </span>
      {message && (
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={message}>
                  {message.startsWith("Reconnecting") ? (
                    <Spinner aria-hidden="true" />
                  ) : (
                    <WifiOff aria-hidden="true" />
                  )}
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>{message}</TooltipContent>
          </Tooltip>
          <PopoverContent align="end">
            <p className="font-medium">{message}</p>
            <p className="text-muted-foreground">
              {message.includes("access")
                ? "Check your workspace access before trying again."
                : "Live updates will resume automatically when the connection returns."}
            </p>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
