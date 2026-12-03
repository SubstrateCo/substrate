import { useState, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function VideoPreviewLink({
  filename,
  contentType,
  children,
  href,
  ...props
}: ComponentProps<"a"> & { filename?: string; contentType?: string; href: string }) {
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
              <video
                controls
                playsInline
                preload="metadata"
                aria-label={filename}
                className="max-h-96 w-full rounded-lg"
              >
                <source src={href} type={contentType} />
                Your browser cannot play this video. Download it to open.
              </video>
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
