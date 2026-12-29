import type { Attachment } from "@substrate/contracts/files/attachments";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";

import {
  AttachmentViewerContent,
  AttachmentViewerFooter,
  AttachmentViewerHeader,
} from "./attachment-viewer";
import { fitViewerImage, imageFileActions } from "./image-viewer-helpers";
import { useImageSwipe } from "./use-image-swipe";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ActionContextMenu } from "@/components/layout/actions/action-context-menu";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription } from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { Spinner } from "@/components/ui/spinner";
import { usePhone } from "@/hooks/media/use-media-query";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";
import { ArrowUpRight, ChevronLeft, ChevronRight, RotateCw, ZoomIn, ZoomOut } from "lucide-react";

export type ImageViewerSender = { actor: ActorIdentity; createdAt: string };

type ImageView = {
  id: string;
  status: "loading" | "ready" | "failed";
  rotation: number;
  zoom: number;
  natural: { width: number; height: number };
  idle: boolean;
};

type CssVars = CSSProperties & Record<`--${string}`, string>;

const initialView = (id: string): ImageView => ({
  id,
  status: "loading",
  rotation: 0,
  zoom: 1,
  natural: { width: 0, height: 0 },
  idle: false,
});

type ViewableImage = Pick<Attachment, "id" | "filename" | "contentType">;

export function ImageViewer({
  attachment,
  src,
  href,
  sender,
  position = 0,
  count = 1,
  onPrevious = () => {},
  onNext = () => {},
  onClose,
}: {
  attachment: ViewableImage;
  src: string;
  href: string;
  sender?: ImageViewerSender;
  position?: number;
  count?: number;
  onPrevious?: () => void;
  onNext?: () => void;
  onClose: () => void;
}) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const dialog = useRef<HTMLDivElement>(null);
  const { view, updateView, showControls, viewingImage, controlsClass } = useImageView(
    attachment.id,
    dialog,
  );
  const { status, rotation, zoom, natural } = view;
  const phone = usePhone();
  const swipe = useImageSwipe({ zoom, count, onPrevious, onNext, onClose });

  const actions = imageFileActions({
    href,
    filename: attachment.filename,
    contentType: attachment.contentType,
  });
  const fit = fitViewerImage(natural, viewport, rotation, zoom);
  const stageStyle: CssVars = {
    "--viewer-width": `${fit.width}px`,
    "--viewer-height": `${fit.height}px`,
  };
  const imageStyle: CssVars = {
    "--image-width": `${fit.imageWidth}px`,
    "--image-height": `${fit.imageHeight}px`,
    "--image-rotation": `${rotation}deg`,
  };

  // The portal mounts after this component's first effect, so observe the actual ref attachment.
  const observeStage = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const ready = status === "ready";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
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
          if (event.target !== event.currentTarget || count <= 1) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            if (event.key === "ArrowLeft") onPrevious();
            else onNext();
          }
        }}
      >
        {ready && (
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
        <ImageHeader
          filename={attachment.filename}
          controlsClass={controlsClass}
          sender={sender}
          phone={phone}
          position={position}
          count={count}
        />
        <div
          ref={observeStage}
          {...(phone && swipe)}
          className={cn(
            "relative z-0 min-h-0 flex-1 overflow-auto max-md:pointer-coarse:overscroll-contain",
            zoom === 1 && "max-md:pointer-coarse:touch-pinch-zoom",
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
                    !ready && "invisible",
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
                      onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
                        updateView(() => ({ natural: { width, height }, status: "ready" }))
                      }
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
          <ImageControls ready={ready} phone={phone} zoom={zoom} updateView={updateView} />
          {count > 1 && (
            <div
              role="group"
              aria-label="Image navigation"
              className="flex gap-0.5 max-md:pointer-coarse:order-first max-md:pointer-coarse:w-full max-md:pointer-coarse:items-center max-md:pointer-coarse:justify-center"
            >
              <IconAction label="Previous image" onClick={onPrevious}>
                <ChevronLeft aria-hidden="true" />
              </IconAction>
              <span
                aria-live="polite"
                className="hidden px-3 tabular-nums max-md:pointer-coarse:inline"
              >
                {position + 1} / {count}
              </span>
              <IconAction label="Next image" onClick={onNext}>
                <ChevronRight aria-hidden="true" />
              </IconAction>
            </div>
          )}
          <div
            role="group"
            aria-label="Image file actions"
            className="ml-auto flex gap-0.5 max-md:pointer-coarse:gap-0"
          >
            {actions.map(({ label, icon: Icon, onSelect }) => (
              <IconAction key={label} label={label} onClick={onSelect}>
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

function ImageHeader({
  filename,
  controlsClass,
  sender,
  phone,
  position,
  count,
}: {
  filename: string;
  controlsClass: string;
  sender?: ImageViewerSender;
  phone: boolean;
  position: number;
  count: number;
}) {
  return (
    <AttachmentViewerHeader
      filename={filename}
      className={controlsClass}
      closeLabel="Close image viewer"
      avatar={sender && <ActorAvatar actor={sender.actor} size="md" />}
      description={
        <DialogDescription>
          <span className="max-md:pointer-coarse:block max-md:pointer-coarse:truncate">
            {sender && (
              <>
                {sender.actor.name} ·{" "}
                <Timestamp value={sender.createdAt} format={phone ? "time" : "datetime"} />
              </>
            )}
            {(!phone || !sender) && `${sender ? " · " : ""}Image ${position + 1} of ${count}`}
          </span>
        </DialogDescription>
      }
    />
  );
}

function ImageControls({
  ready,
  phone,
  zoom,
  updateView,
}: {
  ready: boolean;
  phone: boolean;
  zoom: number;
  updateView: (patch: (current: ImageView) => Partial<ImageView>) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Image view"
      className="flex items-center gap-0.5 max-md:pointer-coarse:gap-0"
    >
      <IconAction
        label="Rotate image"
        disabled={!ready}
        onClick={() => updateView((c) => ({ rotation: (c.rotation + 90) % 360 }))}
      >
        <RotateCw aria-hidden="true" />
      </IconAction>
      <IconAction
        label="Zoom out"
        disabled={!ready || zoom <= 1}
        onClick={() => updateView((c) => ({ zoom: Math.max(1, c.zoom - 0.5) }))}
      >
        <ZoomOut aria-hidden="true" />
      </IconAction>
      <Button
        variant="ghost"
        size={phone ? "icon-touch" : "sm"}
        aria-label="Reset zoom"
        disabled={!ready}
        onClick={() => updateView(() => ({ zoom: 1 }))}
      >
        {Math.round(zoom * 100)}%
      </Button>
      <IconAction
        label="Zoom in"
        disabled={!ready || zoom >= 4}
        onClick={() => updateView((c) => ({ zoom: Math.min(4, c.zoom + 0.5) }))}
      >
        <ZoomIn aria-hidden="true" />
      </IconAction>
    </div>
  );
}

function useImageView(id: string, dialog: RefObject<HTMLDivElement | null>) {
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [stored, setStored] = useState(() => initialView(id));
  const view = stored.id === id ? stored : initialView(id);
  const updateView = (patch: (current: ImageView) => Partial<ImageView>) =>
    setStored((previous) => {
      const base = previous.id === id ? previous : initialView(id);
      return { ...base, ...patch(base) };
    });
  const showControls = () => {
    clearTimeout(idleTimer.current);
    setStored((prev) => {
      if (prev.id !== id) return initialView(id);
      return prev.idle ? { ...prev, idle: false } : prev;
    });
  };
  const viewingImage = () => {
    showControls();
    if (view.status !== "ready") return;
    idleTimer.current = setTimeout(() => {
      if (dialog.current?.querySelector("[data-viewer-controls]:focus-within")) return;
      setStored((prev) => (prev.id === id ? { ...prev, idle: true } : prev));
    }, 2500);
  };

  useEffect(() => () => clearTimeout(idleTimer.current), []);

  const controlsClass = cn(
    "relative z-10 transition-opacity duration-200 focus-within:pointer-events-auto focus-within:opacity-100 motion-reduce:transition-none",
    view.idle && "pointer-events-none opacity-0",
  );
  return { view, updateView, showControls, viewingImage, controlsClass };
}
