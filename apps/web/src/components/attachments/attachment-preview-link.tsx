import { useState, type ComponentProps, type ReactNode } from "react";

import {
  AttachmentViewerContent,
  AttachmentViewerDownload,
  AttachmentViewerFooter,
  AttachmentViewerHeader,
} from "./attachment-viewer";
import { Dialog } from "@/components/ui/dialog";

export function AttachmentPreviewLink({
  filename,
  href,
  children,
  renderPreview,
  ...props
}: ComponentProps<"a"> & {
  filename: string;
  href: string;
  renderPreview: () => ReactNode;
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
            <AttachmentViewerHeader filename={filename} closeLabel="Close attachment viewer" />
            {renderPreview()}
            <AttachmentViewerFooter>
              <div className="ml-auto flex gap-0.5">
                <AttachmentViewerDownload href={href} filename={filename} />
              </div>
            </AttachmentViewerFooter>
          </AttachmentViewerContent>
        </Dialog>
      )}
    </>
  );
}
