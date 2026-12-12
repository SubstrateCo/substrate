import { useState, type ComponentProps } from "react";

import { MediaPlayer } from "./media-player";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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
          <DialogContent size="lg" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{filename}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <MediaPlayer
                src={playbackHref ?? href}
                autoPlay={autoPlay}
                filename={filename ?? "Media"}
                contentType={contentType ?? ""}
              />
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" asChild>
                <a href={href} download={filename} target="_blank" rel="noopener noreferrer">
                  Download
                </a>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
