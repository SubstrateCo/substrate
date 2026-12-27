import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media-ipc";

import { useEffect, useState } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { MeetingDialog } from "@/components/meetings/session/meeting-device-dialog";
import { Button } from "@/components/ui/button";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "cn";
import { MonitorUp } from "lucide-react";

type CaptureKind = ScreenCaptureRequest["sources"][number]["kind"];
const kinds = [
  { kind: "screen", label: "Screens", empty: "No screens to share", cols: "grid-cols-2" },
  {
    kind: "window",
    label: "Windows",
    empty: "No windows to share",
    cols: "grid-cols-2 sm:grid-cols-3",
  },
] as const;

function MeetingSharePicker({
  request,
  onSelect,
}: {
  request: ScreenCaptureRequest;
  onSelect: (sourceId: string | null) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const byKind = {
    screen: request.sources.filter((s) => s.kind === "screen"),
    window: request.sources.filter((s) => s.kind === "window"),
  };
  const [tab, setTab] = useState<CaptureKind>(byKind.screen.length ? "screen" : "window");
  const chosen = request.sources.find((s) => s.id === selected);
  return (
    <MeetingDialog
      size="lg"
      title="Share your screen"
      description="Everyone in the meeting can see what you share. System audio is not shared."
      onClose={() => onSelect(null)}
      footer={
        <>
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
        </>
      }
    >
      {request.sources.length ? (
        <Tabs
          listLayout="fill"
          value={tab}
          onValueChange={(v) => {
            setTab(v === "window" ? "window" : "screen");
            setSelected(null);
          }}
        >
          <div className="grid h-8">
            <TabsList>
              {kinds.map(({ kind, label }) => (
                <TabsTrigger key={kind} value={kind}>
                  {label}
                  <span className="text-muted-foreground tabular-nums">{byKind[kind].length}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {kinds.map(({ kind, label, empty, cols }) => (
            <TabsContent key={kind} value={kind}>
              <div className="-m-1 h-80 overflow-y-auto p-1">
                {byKind[kind].length ? (
                  <div role="group" aria-label={label} className={cn("grid gap-2", cols)}>
                    {byKind[kind].map((source) => {
                      const active = selected === source.id;
                      return (
                        <span key={source.id} className="grid min-w-0 grid-cols-1">
                          <Pressable
                            // oxlint-disable-next-line deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy.
                            focusShape="card"
                            aria-pressed={active}
                            title={source.name}
                            onClick={() => setSelected(source.id)}
                            onDoubleClick={() => onSelect(source.id)}
                          >
                            <span className="group flex min-w-0 flex-col gap-2 rounded-lg p-1">
                              <span
                                className={cn(
                                  "flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border bg-inset transition-colors",
                                  active
                                    ? "border-primary ring-2 ring-primary/40"
                                    : "group-hover:border-foreground/30",
                                )}
                              >
                                <Image src={source.thumbnail} alt="" layout="fill" fit="contain" />
                              </span>
                              <span
                                className={cn(
                                  "truncate px-0.5 text-center text-sm",
                                  active
                                    ? "text-foreground"
                                    : "text-muted-foreground group-hover:text-foreground",
                                )}
                              >
                                {source.name}
                              </span>
                            </span>
                          </Pressable>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex h-full items-center justify-center">
                    <ContentNotice variant="compact" icon={MonitorUp} title={empty} />
                  </div>
                )}
              </div>
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <ContentNotice
          variant="compact"
          icon={MonitorUp}
          title="No screens or windows available"
          description="Open a window and try sharing again. Your system may also need screen recording permission."
        />
      )}
    </MeetingDialog>
  );
}

export function MeetingNativeShare({ active }: { active: boolean }) {
  const desktopWindow: Window & { substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  const [request, setRequest] = useState<ScreenCaptureRequest | null>(null);
  useEffect(() => {
    if (!bridge) return;
    const onReq = bridge.onScreenCaptureRequest((req) =>
      active
        ? setRequest(req)
        : void bridge.selectScreenCapture({ requestId: req.requestId, sourceId: null }),
    );
    const onEnd = bridge.onScreenCaptureEnded((id) =>
      setRequest((cur) => (cur?.requestId === id ? null : cur)),
    );
    return () => {
      onReq();
      onEnd();
    };
  }, [active, bridge]);
  useEffect(() => {
    if (active || !request || !bridge) return;
    void bridge
      .selectScreenCapture({ requestId: request.requestId, sourceId: null })
      .catch(() => {})
      .then(() => setRequest((cur) => (cur?.requestId === request.requestId ? null : cur)));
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
