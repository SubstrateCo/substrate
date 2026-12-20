import type { Attachment } from "@substrate/contracts/files/attachments";
import { imagePreviewType } from "@substrate/contracts/files/media";

import { useCallback, useState, type CSSProperties } from "react";

import { AttachmentList } from "@/components/attachments/attachment-list";
import { ImageViewer, type ImageViewerSender } from "@/components/attachments/image-viewer";
import {
  forgetImageSize,
  getRememberedImageSize,
  imageFileActions,
  rememberImageSize,
  type ImageSize,
} from "@/components/attachments/image-viewer-helpers";
import type { TextPreview } from "@/components/attachments/markdown-preview";
import { ActionContextMenu } from "@/components/layout/actions/action-context-menu";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { AudioAttachment } from "@/components/voice/audio-attachment";
import type { TranscriptionTarget } from "@/queries/files/transcription";
import { cn } from "cn";

const isImage = (attachment: Attachment) =>
  !!imagePreviewType(attachment.contentType, attachment.filename);

export function MessageAttachments({
  attachments,
  href,
  playbackHref,
  previewHref,
  loadTextPreview,
  sender,
  audioTarget,
}: {
  attachments: Attachment[];
  href: (attachment: Attachment) => string;
  playbackHref: (attachment: Attachment) => string;
  previewHref: (attachment: Attachment) => string;
  loadTextPreview: (attachment: Attachment, signal: AbortSignal) => Promise<TextPreview>;
  sender?: ImageViewerSender;
  audioTarget?: (attachment: Attachment) => TranscriptionTarget;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imageSizes, setImageSizes] = useState<Record<string, ImageSize | null | undefined>>({});
  const images = attachments.filter(isImage);
  const audio = attachments.filter((attachment) => attachment.contentType.startsWith("audio/"));
  const files = attachments.filter(
    (attachment) => !isImage(attachment) && !attachment.contentType.startsWith("audio/"),
  );
  const position = images.findIndex((attachment) => attachment.id === selectedId);
  const selected = images.find((attachment) => attachment.id === selectedId);
  const mosaic = images.length > 1;

  const recordSize = (id: string, src: string, size: ImageSize | null) =>
    setImageSizes((previous) => {
      const current = id in previous ? previous[id] : getRememberedImageSize(src);
      if (
        current === size ||
        (current && size && current.width === size.width && current.height === size.height)
      )
        return previous;
      return { ...previous, [id]: size };
    });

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
                  onSize={(next) => recordSize(attachment.id, src, next)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {!!audio.length && (
        <div className="my-2 grid gap-2">
          {audio.map((attachment) => (
            <AudioAttachment
              key={attachment.id}
              attachment={attachment}
              href={href(attachment)}
              playbackHref={playbackHref(attachment)}
              target={audioTarget?.(attachment)}
            />
          ))}
        </div>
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
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(() =>
    remembered ? "ready" : "loading",
  );
  const commitLoaded = useCallback(
    (element: HTMLImageElement) => {
      const measured = { width: element.naturalWidth, height: element.naturalHeight };
      rememberImageSize(src, measured);
      setStatus("ready");
      onSize(measured);
    },
    [src, onSize],
  );
  const observeLoaded = useCallback(
    (element: HTMLImageElement | null) => {
      if (element?.complete && element.naturalWidth > 0) commitLoaded(element);
    },
    [commitLoaded],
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
                onLoad={(event) => commitLoaded(event.currentTarget)}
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
