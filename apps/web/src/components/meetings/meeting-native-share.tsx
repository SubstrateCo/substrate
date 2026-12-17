import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media-ipc";

import { useEffect, useState } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
/* oxlint-disable deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */
import { Pressable } from "@/components/ui/pressable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "cn";
import { MonitorUp } from "lucide-react";

type CaptureSource = ScreenCaptureRequest["sources"][number];
type CaptureKind = CaptureSource["kind"];

const kinds = [
  { kind: "screen", label: "Screens", empty: "No screens to share", columns: "grid-cols-2" },
  {
    kind: "window",
    label: "Windows",
    empty: "No windows to share",
    columns: "grid-cols-2 sm:grid-cols-3",
  },
] as const;

function SourceTile({
  source,
  selected,
  onSelect,
  onShare,
}: {
  source: CaptureSource;
  selected: boolean;
  onSelect: () => void;
  onShare: () => void;
}) {
  return (
    <span className="grid min-w-0 grid-cols-1">
      <Pressable
        focusShape="card"
        aria-pressed={selected}
        title={source.name}
        onClick={onSelect}
        onDoubleClick={onShare}
      >
        <span className="group flex min-w-0 flex-col gap-2 rounded-lg p-1">
          <span
            className={cn(
              "flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border bg-inset transition-colors",
              selected
                ? "border-primary ring-2 ring-primary/40"
                : "group-hover:border-foreground/30",
            )}
          >
            <Image src={source.thumbnail} alt="" layout="fill" fit="contain" />
          </span>
          <span
            className={cn(
              "truncate px-0.5 text-center text-sm",
              selected ? "text-foreground" : "text-muted-foreground group-hover:text-foreground",
            )}
          >
            {source.name}
          </span>
        </span>
      </Pressable>
    </span>
  );
}

function MeetingSharePicker({
  request,
  onSelect,
}: {
  request: ScreenCaptureRequest;
  onSelect: (sourceId: string | null) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<CaptureKind>(
    request.sources.some((source) => source.kind === "screen") ? "screen" : "window",
  );
  const chosen = request.sources.find((source) => source.id === selected);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onSelect(null);
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Share your screen</DialogTitle>
          <DialogDescription>
            Everyone in the meeting can see what you share. System audio is not shared.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {request.sources.length ? (
            <Tabs
              listLayout="fill"
              value={tab}
              onValueChange={(value) => setTab(value === "window" ? "window" : "screen")}
            >
              <div className="grid h-8">
                <TabsList>
                  {kinds.map(({ kind, label }) => (
                    <TabsTrigger key={kind} value={kind}>
                      {label}
                      <span className="text-muted-foreground tabular-nums">
                        {request.sources.filter((source) => source.kind === kind).length}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              {kinds.map(({ kind, label, empty, columns }) => {
                const sources = request.sources.filter((source) => source.kind === kind);
                return (
                  <TabsContent key={kind} value={kind}>
                    <div className="-m-1 h-80 overflow-y-auto p-1">
                      {sources.length ? (
                        <div role="group" aria-label={label} className={cn("grid gap-2", columns)}>
                          {sources.map((source) => (
                            <SourceTile
                              key={source.id}
                              source={source}
                              selected={selected === source.id}
                              onSelect={() => setSelected(source.id)}
                              onShare={() => onSelect(source.id)}
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="flex h-full items-center justify-center">
                          <ContentNotice variant="compact" icon={MonitorUp} title={empty} />
                        </div>
                      )}
                    </div>
                  </TabsContent>
                );
              })}
            </Tabs>
          ) : (
            <ContentNotice
              variant="compact"
              icon={MonitorUp}
              title="No screens or windows available"
              description="Open a window and try sharing again. Your system may also need screen recording permission."
            />
          )}
        </DialogBody>
        <DialogFooter>
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {chosen && (
              <>
                Sharing <span className="font-medium text-foreground">{chosen.name}</span>
              </>
            )}
          </span>
          <Button variant="outline" onClick={() => onSelect(null)}>
            Cancel
          </Button>
          <Button disabled={!selected} onClick={() => onSelect(selected)}>
            Share
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MeetingNativeShare({ active }: { active: boolean }) {
  const desktopWindow: Window & { substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  const [request, setRequest] = useState<ScreenCaptureRequest | null>(null);
  useEffect(() => {
    if (!bridge) return;
    const unsubscribe = bridge.onScreenCaptureRequest((request) => {
      if (active) setRequest(request);
      else void bridge.selectScreenCapture({ requestId: request.requestId, sourceId: null });
    });
    const ended = bridge.onScreenCaptureEnded((requestId) =>
      setRequest((current) => (current?.requestId === requestId ? null : current)),
    );
    return () => {
      unsubscribe();
      ended();
    };
  }, [active, bridge]);
  useEffect(() => {
    if (active || !request || !bridge) return;
    void bridge
      .selectScreenCapture({ requestId: request.requestId, sourceId: null })
      .catch(() => {})
      .then(() =>
        setRequest((current) => (current?.requestId === request.requestId ? null : current)),
      );
  }, [active, bridge, request]);
  if (!active || !request || !bridge) return null;
  return (
    <MeetingSharePicker
      key={request.requestId}
      request={request}
      onSelect={(sourceId) => {
        setRequest(null);
        void bridge.selectScreenCapture({ requestId: request.requestId, sourceId });
      }}
    />
  );
}
