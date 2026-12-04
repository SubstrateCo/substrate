import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media";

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
import { MonitorUp } from "lucide-react";

function MeetingSharePicker({
  request,
  onSelect,
}: {
  request: ScreenCaptureRequest;
  onSelect: (sourceId: string | null) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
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
            Choose a screen or window. Everyone in the meeting can see what you share. System audio
            is not shared.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {request.sources.length ? (
            <div
              role="group"
              aria-label="Screens and windows"
              className="grid max-h-96 grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2"
            >
              {request.sources.map((source) => (
                <Button
                  key={source.id}
                  size="selection"
                  variant={selected === source.id ? "accent" : "outline"}
                  aria-pressed={selected === source.id}
                  className="flex-col items-stretch"
                  onClick={() => setSelected(source.id)}
                >
                  <div className="flex min-w-0 flex-col gap-2">
                    <Image
                      src={source.thumbnail}
                      alt=""
                      className="aspect-video w-full rounded-md object-contain"
                    />
                    <span className="truncate text-left text-sm">{source.name}</span>
                  </div>
                </Button>
              ))}
            </div>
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

export function MeetingNativeShare() {
  const desktopWindow: Window & { substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  const [request, setRequest] = useState<ScreenCaptureRequest | null>(null);
  useEffect(() => {
    if (!bridge) return;
    return bridge.onScreenCaptureRequest(setRequest);
  }, [bridge]);
  if (!request || !bridge) return null;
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
