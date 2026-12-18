import { useState, type ComponentProps, type ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { usePhone } from "@/hooks/media/use-media-query";
import { cn } from "cn";
import { Download, X } from "lucide-react";

export function AttachmentViewerContent(props: ComponentProps<typeof DialogContent>) {
  return (
    <DialogContent
      {...props}
      onOpenAutoFocus={(event) => {
        if (props.onOpenAutoFocus) props.onOpenAutoFocus(event);
        else {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus();
        }
      }}
      showCloseButton={false}
      layout="viewer"
    />
  );
}

export function AttachmentViewerHeader({
  filename,
  avatar,
  description,
  closeLabel,
  className,
}: {
  filename: string;
  avatar?: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  className?: string;
}) {
  const phone = usePhone();
  return (
    <header
      data-viewer-controls
      className={cn(
        "relative z-10 flex shrink-0 items-center justify-between gap-4 p-6",
        phone && "gap-3 px-3 pt-safe-2 pb-2",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {avatar}
        <div className="min-w-0">
          <DialogTitle>
            <span className="block truncate">{filename}</span>
          </DialogTitle>
          {description}
        </div>
      </div>
      <DialogClose asChild>
        <IconAction label={closeLabel} size={phone ? "icon-touch" : "icon-sm"}>
          <X aria-hidden="true" />
        </IconAction>
      </DialogClose>
    </header>
  );
}

export function AttachmentViewerFooter({ className, ...props }: ComponentProps<"footer">) {
  const phone = usePhone();
  return (
    <footer
      {...props}
      data-viewer-controls
      className={cn(
        "relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-4 p-6",
        phone && "gap-0 p-1",
        className,
      )}
    />
  );
}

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
  const phone = usePhone();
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
                <IconAction label="Download" size={phone ? "icon-touch" : "icon-sm"} asChild>
                  <a href={href} download={filename}>
                    <Download aria-hidden="true" />
                  </a>
                </IconAction>
              </div>
            </AttachmentViewerFooter>
          </AttachmentViewerContent>
        </Dialog>
      )}
    </>
  );
}
