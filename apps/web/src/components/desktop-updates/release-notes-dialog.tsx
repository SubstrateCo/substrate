import type { ReleaseHighlight } from "@substrate/contracts/desktop/release-notes";
import type { DesktopReleaseNotes } from "@substrate/contracts/desktop/updates-ipc";

import { useState } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { useMediaQuery } from "@/hooks/media/use-media-query";

function HighlightMedia({
  media,
  title,
}: {
  media: NonNullable<ReleaseHighlight["media"]>;
  title: string;
}) {
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [failed, setFailed] = useState(false);
  const unavailable = (
    <div className="flex size-full items-center justify-center p-6 text-sm text-muted-foreground">
      Preview unavailable
    </div>
  );
  if (media.type === "image")
    return (
      <Image
        src={media.src}
        alt={media.alt ?? title}
        layout="fill"
        fit="cover"
        loading="eager"
        referrerPolicy="no-referrer"
        fallback={unavailable}
      />
    );
  if (failed) return unavailable;
  return (
    <video
      className="size-full object-cover"
      src={media.src}
      aria-label={media.alt ?? title}
      autoPlay={!reduceMotion}
      loop={!reduceMotion}
      muted
      playsInline
      controls
      onError={() => setFailed(true)}
    />
  );
}

export function ReleaseNotesDialog({
  notes,
  open,
  onClose,
  onDisable,
}: {
  notes: DesktopReleaseNotes;
  open: boolean;
  onClose: () => void;
  onDisable: () => void;
}) {
  const [index, setIndex] = useState(0);
  const feature = notes[index];
  if (!feature) return null;
  const last = index === notes.length - 1;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="lg"
        showCloseButton={false}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.target instanceof HTMLVideoElement) return;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            setIndex(Math.max(0, index - 1));
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            setIndex(Math.min(notes.length - 1, index + 1));
          }
        }}
      >
        <div
          className={`flex min-h-0 flex-col overflow-hidden rounded-xl md:flex-row ${feature.media ? "h-144 md:h-100" : ""}`}
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 p-6 md:p-8">
            <div key={index} className="flex min-h-0 flex-auto overflow-y-auto overscroll-contain">
              <div className="my-auto flex min-w-0 flex-1 flex-col gap-3">
                <p className="text-xs text-muted-foreground">What’s new in Substrate</p>
                <DialogTitle>{feature.title}</DialogTitle>
                <DialogDescription>{feature.description}</DialogDescription>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-4">
              <div className="flex flex-col items-start gap-2">
                <Button
                  autoFocus
                  size="lg"
                  touchTarget="coarse"
                  onClick={() => {
                    if (last) onClose();
                    else setIndex(index + 1);
                  }}
                >
                  {last ? "Get started" : "Next"}
                </Button>
                <div className="-ml-2.5">
                  <Button variant="ghost" size="sm" touchTarget="coarse" onClick={onDisable}>
                    Hide future release notes
                  </Button>
                </div>
              </div>
              {notes.length > 1 && (
                <nav
                  aria-label="Release highlights"
                  className="-ml-0.5 flex items-center gap-0.5 pointer-coarse:-ml-2.5"
                >
                  {notes.map((note, position) => {
                    const label = `Show announcement ${position + 1}: ${note.title}`;
                    return (
                      <ActionTooltip key={`${note.version}:${note.title}`} label={label}>
                        <Button
                          variant="link"
                          size="icon-sm"
                          touchTarget="coarse-square"
                          aria-label={label}
                          aria-current={position === index ? "step" : undefined}
                          onClick={() => setIndex(position)}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-0.5 rounded-full ${position === index ? "w-6 bg-foreground" : "w-3 bg-muted-foreground/40"}`}
                          />
                        </Button>
                      </ActionTooltip>
                    );
                  })}
                </nav>
              )}
            </div>
          </div>
          {feature.media && (
            <div className="order-first h-48 shrink-0 overflow-hidden bg-inset md:order-last md:h-auto md:w-1/2 max-md:landscape:hidden">
              <HighlightMedia key={feature.media.src} media={feature.media} title={feature.title} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
