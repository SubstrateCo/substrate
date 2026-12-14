import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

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
  const style: CSSProperties & { "--meeting-share-columns": string } = {
    "--meeting-share-columns": `repeat(${Math.ceil(Math.sqrt(visible.length))}, minmax(0, 1fr))`,
  };
  const visibleIds = visible.map((share) => share.id).join(",");
  useEffect(() => {
    onVisibleSharesChange?.(visibleIds.split(",").filter(Boolean));
  }, [onVisibleSharesChange, visibleIds]);
  useEffect(() => () => onVisibleSharesChange?.(undefined), [onVisibleSharesChange]);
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
        aria-label="Shared screens"
        className="grid min-h-0 min-w-0 flex-1 auto-rows-fr grid-cols-(--meeting-share-columns) gap-3"
        style={style}
      >
        {visible.map((share) => (
          <div
            key={share.id}
            role="group"
            aria-label={`${share.name}'s shared screen`}
            className="group/tile relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border"
          >
            <div className="min-h-0 flex-1 overflow-hidden bg-inset [&_video]:h-full [&_video]:w-full [&_video]:object-contain">
              {share.content ?? (
                <div
                  role="status"
                  className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground"
                >
                  <Spinner aria-hidden="true" /> Connecting to shared screen…
                </div>
              )}
            </div>
            <div className="absolute inset-x-2 bottom-2 flex items-end justify-between gap-2">
              <p className="pointer-events-none truncate rounded-md bg-surface/85 px-2 py-0.5 text-xs font-medium text-foreground backdrop-blur-sm">
                {share.local ? "You are sharing" : `${share.name} is sharing`}
              </p>
              {!focused && shares.length > 1 && (
                <IconAction
                  label={`Focus ${share.name}'s screen`}
                  size="icon-xs"
                  onClick={() => setFocusedId(share.id)}
                >
                  <Maximize2 />
                </IconAction>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
