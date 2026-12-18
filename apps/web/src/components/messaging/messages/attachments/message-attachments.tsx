import type { Attachment } from "@substrate/contracts/files/attachments";
import { imagePreviewType } from "@substrate/contracts/files/media";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { forgetImageSize, getRememberedImageSize, rememberImageSize } from "./image-size-cache";
import { fitViewerImage, type ImageSize } from "./image-viewer-layout";
import { useImageSwipe } from "./use-image-swipe";
import { AttachmentList } from "@/components/attachments/attachment-list";
import {
  AttachmentViewerContent,
  AttachmentViewerHeader,
  AttachmentViewerFooter,
} from "@/components/attachments/attachment-viewer";
import { imageFileActions } from "@/components/attachments/image-file-actions";
import type { TextPreview } from "@/components/attachments/markdown-preview";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ActionContextMenu } from "@/components/layout/actions/action-context-menu";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription } from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useCoarsePointer, useMinWidth } from "@/hooks/media/use-media-query";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";
import { ArrowUpRight, ChevronLeft, ChevronRight, RotateCw, ZoomIn, ZoomOut } from "lucide-react";

const isImage = (attachment: Attachment) =>
  !!imagePreviewType(attachment.contentType, attachment.filename);

export function MessageAttachments({
  attachments,
  href,
  playbackHref,
  previewHref,
  loadTextPreview,
  sender,
}: {
  attachments: Attachment[];
  href: (attachment: Attachment) => string;
  playbackHref: (attachment: Attachment) => string;
  previewHref: (attachment: Attachment) => string;
  loadTextPreview: (attachment: Attachment, signal: AbortSignal) => Promise<TextPreview>;
  sender?: ImageViewerSender;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imageSizes, setImageSizes] = useState<Record<string, ImageSize | null | undefined>>({});
  const images = attachments.filter(isImage);
  const files = attachments.filter((attachment) => !isImage(attachment));
  const position = images.findIndex((attachment) => attachment.id === selectedId);
  const selected = images.find((attachment) => attachment.id === selectedId);
  const mosaic = images.length > 1;
  return (
    <>
      {!!images.length && (
        <ul
          aria-label="Image attachments"
          className={cn(
            "my-2 w-full min-w-0 items-start gap-2",
            mosaic
              ? "flex max-w-2xl flex-wrap max-md:pointer-coarse:grid max-md:pointer-coarse:grid-cols-2"
              : "max-w-md",
          )}
        >
          {images.map((attachment) => {
            const src = previewHref(attachment);
            const size =
              attachment.id in imageSizes ? imageSizes[attachment.id] : getRememberedImageSize(src);
            const ratio = size ? Math.max(0.5, Math.min(2, size.width / size.height)) : 1;
            // Bounded aspect weighting gives wide images room without squeezing their neighbours.
            const style: CSSProperties & Record<`--${string}`, string> = {
              "--mosaic-basis": `${Math.min(size?.width ?? 128, ratio * 96)}px`,
              "--mosaic-grow": String(ratio),
            };
            return (
              <li
                key={attachment.id}
                className={cn(
                  "min-w-0",
                  mosaic && size === null && "basis-full max-md:pointer-coarse:col-span-2",
                  mosaic && size !== null && "grow-(--mosaic-grow) basis-(--mosaic-basis)",
                  mosaic && "max-md:pointer-coarse:last:odd:col-span-2",
                )}
                style={mosaic ? style : undefined}
              >
                <ImageThumbnail
                  mosaic={mosaic}
                  attachment={attachment}
                  src={src}
                  href={href(attachment)}
                  onOpen={() => setSelectedId(attachment.id)}
                  onSize={(size) =>
                    setImageSizes((previous) => {
                      const current =
                        attachment.id in previous
                          ? previous[attachment.id]
                          : getRememberedImageSize(src);
                      if (
                        current === size ||
                        (current &&
                          size &&
                          current.width === size.width &&
                          current.height === size.height)
                      ) {
                        return previous;
                      }
                      return {
                        ...previous,
                        [attachment.id]: size,
                      };
                    })
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
      <AttachmentList
        attachments={files}
        href={href}
        playbackHref={playbackHref}
        loadTextPreview={loadTextPreview}
        compact
      />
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
  mosaic,
  attachment,
  src,
  href,
  onOpen,
  onSize,
}: {
  mosaic: boolean;
  attachment: Attachment;
  src: string;
  href: string;
  onOpen: () => void;
  onSize: (size: ImageSize | null) => void;
}) {
  const remembered = getRememberedImageSize(src) !== undefined;
  const [status, setStatus] = useState<ImageView["status"]>(() =>
    remembered ? "ready" : "loading",
  );
  const observeLoaded = useCallback(
    (element: HTMLImageElement | null) => {
      if (!element || !element.complete || element.naturalWidth <= 0) return;
      const measured = { width: element.naturalWidth, height: element.naturalHeight };
      rememberImageSize(src, measured);
      setStatus("ready");
      onSize(measured);
    },
    [src, onSize],
  );
  if (status === "failed")
    return (
      <AttachmentList
        attachments={[attachment]}
        href={() => href}
        playbackHref={() => href}
        compact
      />
    );
  return (
    <div className="w-full overflow-hidden rounded-md border bg-muted">
      <div
        className={cn(
          "grid h-48 w-full cursor-zoom-in grid-cols-1 grid-rows-1",
          mosaic &&
            "max-md:pointer-coarse:aspect-4/3 max-md:pointer-coarse:h-auto max-md:pointer-coarse:max-h-48",
        )}
      >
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
          <Pressable onClick={onOpen} aria-label={`Preview ${attachment.filename}`}>
            <span className="relative flex size-full min-h-0 items-center justify-center">
              {status === "loading" && (
                <div className="absolute inset-0">
                  <Skeleton />
                </div>
              )}
              <Image
                ref={observeLoaded}
                src={src}
                alt={attachment.filename}
                loading={remembered ? "eager" : "lazy"}
                decoding={remembered ? "sync" : "async"}
                layout="bounded"
                fit="contain"
                onLoad={(event) => {
                  const measured = {
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  };
                  rememberImageSize(src, measured);
                  setStatus("ready");
                  onSize(measured);
                }}
                onError={() => {
                  forgetImageSize(src);
                  setStatus("failed");
                  onSize(null);
                }}
              />
            </span>
          </Pressable>
        </ActionContextMenu>
      </div>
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
  const [stored, setStored] = useState(() => initialView(attachment.id));
  const view = stored.id === attachment.id ? stored : initialView(attachment.id);
  const { idle, status, rotation, zoom, natural } = view;
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
  const swipe = useImageSwipe({ zoom, count, onPrevious, onNext, onClose });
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
      <AttachmentViewerContent
        ref={dialog}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          dialog.current?.focus();
        }}
        onPointerMove={showControls}
        onPointerDown={phone ? (event) => event.stopPropagation() : undefined}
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
            <Image src={src} alt="" layout="fill" fit="cover" />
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
        <AttachmentViewerHeader
          filename={attachment.filename}
          className={controlsClass}
          closeLabel="Close image viewer"
          avatar={sender && <ActorAvatar actor={sender.actor} size="md" />}
          description={
            <DialogDescription>
              <span className={phone ? "block truncate" : undefined}>
                {sender && (
                  <>
                    {sender.actor.name} ·{" "}
                    <Timestamp value={sender.createdAt} format={phone ? "time" : "datetime"} />
                  </>
                )}
                {(!phone || !sender) && (
                  <>
                    {sender && " · "}Image {position + 1} of {count}
                  </>
                )}
              </span>
            </DialogDescription>
          }
        />
        <div
          ref={observeStage}
          {...(phone && swipe)}
          className={cn(
            "relative z-0 min-h-0 flex-1 overflow-auto",
            phone && "overscroll-contain",
            phone && zoom === 1 && "touch-pinch-zoom",
          )}
        >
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
                <div
                  className={cn(
                    "col-start-1 row-start-1 h-(--image-height) w-(--image-width) max-w-none rotate-(--image-rotation)",
                    status !== "ready" && "invisible",
                  )}
                  style={imageStyle}
                >
                  <ActionContextMenu actions={[actions]}>
                    <Image
                      src={src}
                      alt={attachment.filename}
                      loading="eager"
                      draggable={false}
                      layout="fill"
                      fit="contain"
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
                </div>
              </>
            )}
          </div>
        </div>
        <AttachmentViewerFooter className={controlsClass}>
          <div
            role="group"
            aria-label="Image view"
            className={cn("flex items-center", !phone && "gap-0.5")}
          >
            <IconAction
              label="Rotate image"
              size={phone ? "icon-touch" : "icon-sm"}
              disabled={status !== "ready"}
              onClick={() => updateView((current) => ({ rotation: (current.rotation + 90) % 360 }))}
            >
              <RotateCw aria-hidden="true" />
            </IconAction>
            <IconAction
              label="Zoom out"
              size={phone ? "icon-touch" : "icon-sm"}
              disabled={status !== "ready" || zoom <= 1}
              onClick={() => updateView((current) => ({ zoom: Math.max(1, current.zoom - 0.5) }))}
            >
              <ZoomOut aria-hidden="true" />
            </IconAction>
            <Button
              variant="ghost"
              size={phone ? "icon-touch" : "sm"}
              aria-label="Reset zoom"
              disabled={status !== "ready"}
              onClick={() => updateView(() => ({ zoom: 1 }))}
            >
              {Math.round(zoom * 100)}%
            </Button>
            <IconAction
              label="Zoom in"
              size={phone ? "icon-touch" : "icon-sm"}
              disabled={status !== "ready" || zoom >= 4}
              onClick={() => updateView((current) => ({ zoom: Math.min(4, current.zoom + 0.5) }))}
            >
              <ZoomIn aria-hidden="true" />
            </IconAction>
          </div>
          {count > 1 && (
            <div
              role="group"
              aria-label="Image navigation"
              className={cn(
                "flex gap-0.5",
                phone && "order-first w-full items-center justify-center",
              )}
            >
              <IconAction
                label="Previous image"
                size={phone ? "icon-touch" : "icon-sm"}
                onClick={onPrevious}
              >
                <ChevronLeft aria-hidden="true" />
              </IconAction>
              {phone && (
                <span aria-live="polite" className="px-3 tabular-nums">
                  {position + 1} / {count}
                </span>
              )}
              <IconAction
                label="Next image"
                size={phone ? "icon-touch" : "icon-sm"}
                onClick={onNext}
              >
                <ChevronRight aria-hidden="true" />
              </IconAction>
            </div>
          )}
          <div
            role="group"
            aria-label="Image file actions"
            className={cn("ml-auto flex", !phone && "gap-0.5")}
          >
            {actions.map(({ label, icon: Icon, onSelect }) => (
              <IconAction
                key={label}
                label={label}
                size={phone ? "icon-touch" : "icon-sm"}
                onClick={onSelect}
              >
                <Icon aria-hidden="true" />
              </IconAction>
            ))}
            <ActionTooltip label="Open original image">
              <Button asChild variant="ghost" size={phone ? "icon-touch" : "icon-sm"}>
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
        </AttachmentViewerFooter>
      </AttachmentViewerContent>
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
