import type { ComponentProps } from "react";

import { AttachmentPreviewLink } from "./attachment-preview-link";
import { MediaPlayer } from "./media-player";

export function MediaPreviewLink({
  filename,
  contentType,
  children,
  href,
  playbackHref,
  autoPlay,
  ...props
}: ComponentProps<"a"> & {
  filename?: string;
  contentType?: string;
  href: string;
  playbackHref?: string;
  autoPlay?: boolean;
}) {
  return (
    <AttachmentPreviewLink
      {...props}
      href={href}
      filename={filename ?? "Media"}
      renderPreview={() => (
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto px-6 py-4">
          <div className="flex h-full w-full min-w-0 items-center">
            <MediaPlayer
              src={playbackHref ?? href}
              autoPlay={autoPlay}
              filename={filename ?? "Media"}
              contentType={contentType ?? ""}
              fill
            />
          </div>
        </div>
      )}
    >
      {children}
    </AttachmentPreviewLink>
  );
}
