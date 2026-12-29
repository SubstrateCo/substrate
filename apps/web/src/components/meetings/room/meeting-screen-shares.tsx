import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { StageTile } from "./stage-tile";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Grid2X2, Maximize2 } from "lucide-react";

export type MeetingScreenShareView = {
  id: string;
  name: string;
  local: boolean;
  content: ReactNode;
};

export function MeetingScreenShares({
  shares,
  onVisibleSharesChange,
}: {
  shares: MeetingScreenShareView[];
  onVisibleSharesChange?: (ids: string[] | undefined) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused = shares.find((share) => share.id === focusedId);
  if (focusedId && !focused) setFocusedId(null);
  const visible = focused ? [focused] : shares;
  const visibleIds = visible.map((share) => share.id).join(",");
  useEffect(() => {
    onVisibleSharesChange?.(visibleIds ? visibleIds.split(",") : []);
  }, [onVisibleSharesChange, visibleIds]);
  useEffect(() => () => onVisibleSharesChange?.(undefined), [onVisibleSharesChange]);
  const gridStyle: CSSProperties & { "--meeting-share-columns": string } = {
    "--meeting-share-columns": `repeat(${Math.ceil(Math.sqrt(visible.length))}, minmax(0, 1fr))`,
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {focused && shares.length > 1 && (
        <div role="group" aria-label="Screen shares" className="flex shrink-0 flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setFocusedId(null)}>
            <Grid2X2 /> Show all shares
          </Button>
          {shares
            .filter((share) => share.id !== focused.id)
            .map((share) => (
              <Button
                key={share.id}
                variant="outline"
                size="sm"
                onClick={() => setFocusedId(share.id)}
              >
                View {share.local ? "your screen" : `${share.name}'s screen`}
              </Button>
            ))}
        </div>
      )}
      <div
        role="group"
        aria-label="Shared screens"
        className="grid min-h-0 min-w-0 flex-1 auto-rows-fr grid-cols-(--meeting-share-columns) gap-3"
        style={gridStyle}
      >
        {visible.map((share) => (
          <StageTile
            key={share.id}
            aria-label={`${share.name}'s shared screen`}
            label={share.local ? "You are sharing" : `${share.name} is sharing`}
            action={
              !focused &&
              shares.length > 1 && (
                <IconAction
                  label={`Focus ${share.name}'s screen`}
                  size="icon-xs"
                  onClick={() => setFocusedId(share.id)}
                >
                  <Maximize2 />
                </IconAction>
              )
            }
          >
            {share.content ?? (
              <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner aria-hidden="true" /> Connecting to shared screen…
              </div>
            )}
          </StageTile>
        ))}
      </div>
    </div>
  );
}
