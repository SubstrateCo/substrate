import type { Attachment } from "@substrate/contracts/files/attachments";

import { useState, type CSSProperties } from "react";

import { AttachmentList } from "@/components/attachments/attachment-list";
import {
  ImageThumbnail,
  type ImageSize,
} from "@/components/messaging/messages/attachments/image-thumbnail";
import {
  ImageViewer,
  type ImageViewerSender,
} from "@/components/messaging/messages/attachments/image-viewer";
import { cn } from "cn";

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
