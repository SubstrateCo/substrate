import type { Attachment } from "@substrate/contracts/files/attachments";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { fitViewerImage, type ImageSize } from "./image-viewer-layout";
import { AttachmentList } from "@/components/attachments/attachment-list";
import { imageFileActions } from "@/components/attachments/image-file-actions";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ActionContextMenu } from "@/components/layout/actions/action-context-menu";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export function MessageAttachments({
  attachments,
  href,
  previewHref,
  sender,
}: {
  attachments: Attachment[];
  href: (attachment: Attachment) => string;
  previewHref: (attachment: Attachment) => string;
  sender?: ImageViewerSender;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imageSizes, setImageSizes] = useState<Record<string, ImageSize | null | undefined>>({});
  const images = attachments.filter((attachment) => imageTypes.has(attachment.contentType));
  const files = attachments.filter((attachment) => !imageTypes.has(attachment.contentType));
  const position = images.findIndex((attachment) => attachment.id === selectedId);
  const selected = images.find((attachment) => attachment.id === selectedId);
  const mosaic = images.length > 1;
  return (
    <>
      {!!images.length && (
        <ul
          aria-label="Image attachments"
          className={cn(
            "my-2 max-w-md items-start gap-2",
            mosaic ? "flex flex-wrap" : "grid grid-cols-1 sm:grid-cols-2",
          )}
        >
          {images.map((attachment) => {
            const size = imageSizes[attachment.id];
            const ratio = size ? size.width / size.height : 1;
            // Aspect-weighted flex growth keeps rows close in height without cropping or upscaling.
            const style: CSSProperties & Record<`--${string}`, string> = {
              "--mosaic-basis": `${Math.min(size?.width ?? 128, ratio * 96)}px`,
              "--mosaic-grow": String(ratio),
              "--mosaic-width": `${Math.min(size?.width ?? 128, ratio * 128)}px`,
            };
            return (
              <li
                key={attachment.id}
                className={cn(
                  "min-w-0",
                  mosaic && size === null && "basis-full",
                  mosaic &&
                    size !== null &&
                    "max-w-(--mosaic-width) grow-(--mosaic-grow) basis-(--mosaic-basis)",
                )}
                style={mosaic ? style : undefined}
              >
                <ImageThumbnail
                  attachment={attachment}
                  src={previewHref(attachment)}
                  href={href(attachment)}
                  onOpen={() => setSelectedId(attachment.id)}
                  onSize={(size) =>
                    setImageSizes((previous) => ({
                      ...previous,
                      [attachment.id]: size,
                    }))
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
      <AttachmentList attachments={files} href={href} compact />
      {selected && (
        <ImageViewer
          sender={sender}
          attachment={selected}
          src={previewHref(selected)}
          href={href(selected)}
          position={position}
          count={images.length}
          onPrevious={() =>
            setSelectedId(images[(position - 1 + images.length) % images.length]!.id)
          }
          onNext={() => setSelectedId(images[(position + 1) % images.length]!.id)}
          onClose={() => setSelectedId(null)}
        />
      )}
    </>
  );
}

function ImageThumbnail({
  attachment,
  src,
  href,
  onOpen,
  onSize,
}: {
  attachment: Attachment;
  src: string;
  href: string;
  onOpen: () => void;
  onSize: (size: ImageSize | null) => void;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  if (status === "failed")
    return <AttachmentList attachments={[attachment]} href={() => href} compact />;
  return (
    <div className="w-fit max-w-full overflow-hidden rounded-md bg-muted">
      <ActionContextMenu
        actions={[
          imageFileActions({
            href,
            filename: attachment.filename,
            contentType: attachment.contentType,
            onOpen,
          }),
        ]}
      >
        <Pressable
          onClick={onOpen}
          aria-label={`Preview ${attachment.filename}`}
          className="relative block w-fit max-w-full cursor-zoom-in"
        >
          {status === "loading" && <Skeleton className="absolute inset-0" />}
          <Image
            src={src}
            alt={attachment.filename}
            className="block h-auto max-h-64 w-auto max-w-full object-contain"
            onLoad={(event) => {
              setStatus("ready");
              onSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }}
            onError={() => {
              setStatus("failed");
              onSize(null);
            }}
          />
        </Pressable>
      </ActionContextMenu>
    </div>
  );
}

type ImageViewerSender = {
  actor: ActorIdentity;
  createdAt: string;
};

type ImageViewerProps = {
  attachment: Attachment;
  src: string;
  href: string;
  sender?: ImageViewerSender;
  position: number;
  count: number;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
};

function ImageViewer({
  attachment,
  src,
  href,
  sender,
  position,
  count,
  onPrevious,
  onNext,
  onClose,
}: ImageViewerProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  // State for the image on screen. Another attachment ID means a new image, which starts fresh.
  const [stored, setStored] = useState(() => initialView(attachment.id));
  const view = stored.id === attachment.id ? stored : initialView(attachment.id);
  const { idle, status, rotation, zoom, natural } = view;
  const updateView = (patch: (current: ImageView) => Partial<ImageView>) =>
    setStored((previous) => {
      const base = previous.id === attachment.id ? previous : initialView(attachment.id);
      const next = patch(base);
      // SAFETY: `next` is a Partial<ImageView>, so its own keys are ImageView keys.
      const unchanged = (Object.keys(next) as (keyof ImageView)[]).every((key) =>
        Object.is(base[key], next[key]),
      );
      return unchanged && base === previous ? previous : { ...base, ...next };
    });
  const actions = imageFileActions({
    href,
    filename: attachment.filename,
    contentType: attachment.contentType,
  });
  const fit = fitViewerImage(natural, viewport, rotation, zoom);
  const stageStyle: CSSProperties & Record<`--${string}`, string> = {
    "--viewer-width": `${fit.width}px`,
    "--viewer-height": `${fit.height}px`,
  };
  const imageStyle: CSSProperties & Record<`--${string}`, string> = {
    "--image-width": `${fit.imageWidth}px`,
    "--image-height": `${fit.imageHeight}px`,
    "--image-rotation": `${rotation}deg`,
  };

  const showControls = () => {
    clearTimeout(idleTimer.current);
    updateView(() => ({ idle: false }));
  };
  const viewingImage = () => {
    showControls();
    if (status !== "ready") return;
    const id = attachment.id;
    idleTimer.current = setTimeout(() => {
      if (dialog.current?.querySelector("[data-viewer-controls]:focus-within")) return;
      // Only the image that started the timer goes idle.
      setStored((previous) => (previous.id === id ? { ...previous, idle: true } : previous));
    }, 2500);
  };

  // The portal mounts after this component's first effect, so observe the actual ref attachment.
  const observeStage = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => clearTimeout(idleTimer.current), []);

  const controlsClass = cn(
    // oxlint-disable-next-line design/no-custom-motion -- Viewer chrome fades only after image-viewing inactivity.
    "relative z-10 transition-opacity duration-200 focus-within:pointer-events-auto focus-within:opacity-100 motion-reduce:transition-none",
    idle && "pointer-events-none opacity-0",
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={dialog}
        showCloseButton={false}
        // oxlint-disable-next-line shadcn/no-restyle -- Media viewing needs a frameless, locally dark canvas, not the shared form-dialog shell. Large windows inset it to 80% so its close button stays clear of the window controls.
        className="dark inset-0 top-0! left-0! h-full! max-h-none! w-full! max-w-none! translate-x-0 overflow-hidden rounded-none! border-0! bg-background! text-foreground! shadow-none! lg:top-1/10! lg:left-1/10! lg:h-4/5! lg:w-4/5! lg:rounded-xl! lg:border! lg:shadow-floating!"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          dialog.current?.focus();
        }}
        onPointerMove={showControls}
        onFocusCapture={showControls}
        onKeyDown={(event) => {
          showControls();
          if (event.target !== event.currentTarget) return;
          if (count > 1 && event.key === "ArrowLeft") {
            event.preventDefault();
            onPrevious();
          }
          if (count > 1 && event.key === "ArrowRight") {
            event.preventDefault();
            onNext();
          }
        }}
      >
        {status === "ready" && (
          <div
            aria-hidden="true"
            data-slot="image-viewer-backdrop"
            className="pointer-events-none absolute inset-0 scale-125 opacity-60 blur-3xl"
          >
            <Image src={src} alt="" className="size-full object-cover" />
          </div>
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-radial from-transparent via-background/20 to-background/80"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-linear-to-b from-background/70 via-transparent to-background/70"
        />
        <header
          data-viewer-controls
          className={cn(controlsClass, "flex shrink-0 items-center justify-between gap-4 p-6")}
        >
          <div className="flex min-w-0 items-center gap-3">
            {sender && <ActorAvatar actor={sender.actor} size="md" />}
            <div className="min-w-0">
              <DialogTitle className="truncate">{attachment.filename}</DialogTitle>
              <DialogDescription>
                {sender && (
                  <>
                    {sender.actor.name} · <Timestamp value={sender.createdAt} format="datetime" />{" "}
                    ·{" "}
                  </>
                )}
                Image {position + 1} of {count}
              </DialogDescription>
            </div>
          </div>
          <DialogClose asChild>
            <IconAction label="Close image viewer">
              <X aria-hidden="true" />
            </IconAction>
          </DialogClose>
        </header>
        <div ref={observeStage} className="relative z-0 min-h-0 flex-1 overflow-auto">
          <div
            className="grid h-(--viewer-height) min-h-full w-(--viewer-width) min-w-full grid-cols-1 grid-rows-1 place-items-center"
            style={stageStyle}
          >
            {status === "failed" ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                This image couldn’t be loaded. Try downloading the file.
              </p>
            ) : (
              <>
                {status === "loading" && <Spinner aria-label="Loading image" />}
                <ActionContextMenu actions={[actions]}>
                  <Image
                    src={src}
                    alt={attachment.filename}
                    loading="eager"
                    draggable={false}
                    className={cn(
                      "col-start-1 row-start-1 h-(--image-height) w-(--image-width) max-w-none rotate-(--image-rotation) object-contain",
                      status !== "ready" && "invisible",
                    )}
                    style={imageStyle}
                    onLoad={(event) => {
                      const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                      updateView(() => ({ natural: { width, height }, status: "ready" }));
                    }}
                    onError={() => updateView(() => ({ status: "failed" }))}
                    onPointerMove={(event) => {
                      event.stopPropagation();
                      viewingImage();
                    }}
                    onPointerEnter={viewingImage}
                    onPointerLeave={showControls}
                    onPointerDown={() => {
                      dialog.current?.focus();
                      viewingImage();
                    }}
                  />
                </ActionContextMenu>
              </>
            )}
          </div>
        </div>
        <footer
          data-viewer-controls
          className={cn(
            controlsClass,
            "flex shrink-0 flex-wrap items-center justify-between gap-4 p-6",
          )}
        >
          <div role="group" aria-label="Image view" className="flex items-center gap-0.5">
            <IconAction
              label="Rotate image"
              disabled={status !== "ready"}
              onClick={() => updateView((current) => ({ rotation: (current.rotation + 90) % 360 }))}
            >
              <RotateCw aria-hidden="true" />
            </IconAction>
            <IconAction
              label="Zoom out"
              disabled={status !== "ready" || zoom <= 1}
              onClick={() => updateView((current) => ({ zoom: Math.max(1, current.zoom - 0.5) }))}
            >
              <ZoomOut aria-hidden="true" />
            </IconAction>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Reset zoom"
              disabled={status !== "ready"}
              onClick={() => updateView(() => ({ zoom: 1 }))}
            >
              {Math.round(zoom * 100)}%
            </Button>
            <IconAction
              label="Zoom in"
              disabled={status !== "ready" || zoom >= 4}
              onClick={() => updateView((current) => ({ zoom: Math.min(4, current.zoom + 0.5) }))}
            >
              <ZoomIn aria-hidden="true" />
            </IconAction>
          </div>
          {count > 1 && (
            <div role="group" aria-label="Image navigation" className="flex gap-0.5">
              <IconAction label="Previous image" onClick={onPrevious}>
                <ChevronLeft aria-hidden="true" />
              </IconAction>
              <IconAction label="Next image" onClick={onNext}>
                <ChevronRight aria-hidden="true" />
              </IconAction>
            </div>
          )}
          <div role="group" aria-label="Image file actions" className="ml-auto flex gap-0.5">
            {actions.map(({ label, icon: Icon, onSelect }) => (
              <IconAction key={label} label={label} onClick={onSelect}>
                <Icon aria-hidden="true" />
              </IconAction>
            ))}
            <ActionTooltip label="Open original image">
              <Button asChild variant="ghost" size="icon-sm">
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open original image"
                >
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </Button>
            </ActionTooltip>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

type ImageView = {
  id: string;
  status: "loading" | "ready" | "failed";
  rotation: number;
  zoom: number;
  natural: { width: number; height: number };
  idle: boolean;
};

function initialView(id: string): ImageView {
  return {
    id,
    status: "loading",
    rotation: 0,
    zoom: 1,
    natural: { width: 0, height: 0 },
    idle: false,
  };
}
