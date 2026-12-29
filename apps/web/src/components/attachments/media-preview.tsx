import type { ComponentProps } from "react";

import { AttachmentPreviewLink } from "./attachment-viewer";
import { MediaPlayer } from "./media-player";

export function MediaPreviewLink({
  filename = "Media",
  contentType = "",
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
      filename={filename}
      renderPreview={() => (
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto px-6 py-4">
          <div className="flex h-full w-full min-w-0 items-center">
            <MediaPlayer
              src={playbackHref ?? props.href}
              autoPlay={autoPlay}
              filename={filename}
              contentType={contentType}
              fill
            />
          </div>
        </div>
      )}
    />
  );
}
