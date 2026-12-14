import { useState, type ComponentProps } from "react";

import {
  AttachmentViewerContent,
  AttachmentViewerHeader,
  AttachmentViewerFooter,
  AttachmentViewerDownload,
} from "./attachment-viewer";
import { MediaPlayer } from "./media-player";
import { Dialog } from "@/components/ui/dialog";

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
  const [open, setOpen] = useState(false);
  return (
    <>
      <a
        {...props}
        href={href}
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </a>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <AttachmentViewerContent aria-describedby={undefined}>
            <AttachmentViewerHeader
              filename={filename ?? "Media"}
              closeLabel="Close attachment viewer"
            />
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
            <AttachmentViewerFooter>
              <div className="ml-auto flex gap-0.5">
                <AttachmentViewerDownload href={href} filename={filename ?? "Media"} />
              </div>
            </AttachmentViewerFooter>
          </AttachmentViewerContent>
        </Dialog>
      )}
    </>
  );
}
