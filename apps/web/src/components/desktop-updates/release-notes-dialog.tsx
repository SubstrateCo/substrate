import type { ReleaseHighlight } from "@substrate/contracts/desktop/release-notes";
import type { DesktopReleaseNotes } from "@substrate/contracts/desktop/updates-ipc";

import { useRef, useState } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { usePageTransition } from "@/components/motion/use-page-transition";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { useMediaQuery } from "@/hooks/media/use-media-query";
import { ArrowLeft, ArrowRight, Check, EyeOff, X } from "lucide-react";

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
        fit="contain"
        loading="eager"
        referrerPolicy="no-referrer"
        fallback={unavailable}
      />
    );
  if (failed) return unavailable;
  return (
    <video
      className="size-full object-contain"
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
  const [page, setPage] = useState<{
    index: number;
    direction: -1 | 1;
    animated: boolean;
  }>({
    index: 0,
    direction: 1,
    animated: false,
  });
  const { index } = page;
  const content = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const transition = {
    step: index,
    direction: page.direction,
    animated: page.animated,
    active: open,
  };
  const titleMotion = usePageTransition<HTMLHeadingElement>(transition);
  const bodyMotion = usePageTransition<HTMLDivElement>(transition);
  const feature = notes[index];
  if (!feature) return null;
  const last = index === notes.length - 1;

  function navigate(direction: -1 | 1, animated: boolean) {
    const next = Math.max(0, Math.min(notes.length - 1, index + direction));
    if (next === index) return;
    if (body.current) body.current.scrollTop = 0;
    if (next === 0) content.current?.focus({ preventScroll: true });
    setPage({ index: next, direction, animated });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        ref={content}
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.target instanceof HTMLVideoElement) return;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            navigate(-1, false);
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            navigate(1, false);
          }
        }}
      >
        <DialogHeader>
          <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
            <span>What’s new in Substrate</span>
            <div className="flex shrink-0 items-center gap-2">
              <span aria-live="polite" aria-atomic="true" className="tabular-nums">
                {index + 1} of {notes.length}
              </span>
              <IconAction
                label="Close"
                size="icon-xs"
                touchTarget="coarse-square"
                onClick={onClose}
              >
                <X aria-hidden="true" />
              </IconAction>
            </div>
          </div>
          <DialogTitle ref={titleMotion}>{feature.title}</DialogTitle>
        </DialogHeader>
        <DialogBody ref={body}>
          <div ref={bodyMotion} className="grid min-w-0 gap-4">
            {feature.media && (
              <div className="h-48 overflow-hidden rounded-lg bg-inset max-sm:h-40 max-md:landscape:hidden">
                <HighlightMedia
                  key={feature.media.src}
                  media={feature.media}
                  title={feature.title}
                />
              </div>
            )}
            <DialogDescription>{feature.description}</DialogDescription>
          </div>
        </DialogBody>
        <section
          aria-label="Announcement controls"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-xl border-t bg-inset px-5 py-3 max-sm:px-4"
        >
          <Button variant="outline" touchTarget="coarse" onClick={onDisable}>
            <EyeOff aria-hidden="true" />
            Hide future notes
          </Button>
          <div className="flex flex-1 items-center justify-end gap-2">
            {notes.length > 1 && (
              <IconAction
                label="Previous announcement"
                variant="outline"
                size="icon"
                touchTarget="coarse-square"
                disabled={index === 0}
                onClick={(event) => navigate(-1, event.detail > 0)}
              >
                <ArrowLeft aria-hidden="true" />
              </IconAction>
            )}
            <Button
              touchTarget="coarse"
              onClick={(event) => {
                if (last) onClose();
                else navigate(1, event.detail > 0);
              }}
            >
              {last ? "Done" : "Next"}
              {last ? <Check aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
            </Button>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
