import type { ComponentProps, ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useCoarsePointer } from "@/hooks/media/use-coarse-pointer";
import { useMinWidth } from "@/hooks/media/use-min-width";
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
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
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
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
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

export function AttachmentViewerDownload({ href, filename }: { href: string; filename: string }) {
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
  return (
    <IconAction label="Download" size={phone ? "icon-touch" : "icon-sm"} asChild>
      <a href={href} download={filename}>
        <Download aria-hidden="true" />
      </a>
    </IconAction>
  );
}
