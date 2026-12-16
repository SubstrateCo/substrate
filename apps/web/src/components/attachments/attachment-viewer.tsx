import type { ComponentProps, ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useMediaQuery } from "@/hooks/use-media-query";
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
      // oxlint-disable-next-line shadcn/no-restyle -- Attachment viewers share the image viewer's dark canvas and inset desktop frame instead of the form-dialog shell.
      className="dark inset-0 top-0! left-0! h-full! max-h-none! w-full! max-w-none! translate-x-0 overflow-hidden rounded-none! border-0! bg-background! text-foreground! shadow-none! lg:top-1/10! lg:left-1/10! lg:h-4/5! lg:w-4/5! lg:rounded-xl! lg:border! lg:shadow-floating!"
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
  const phone = useMediaQuery("(max-width: 767px) and (pointer: coarse)");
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
  const phone = useMediaQuery("(max-width: 767px) and (pointer: coarse)");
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
  const phone = useMediaQuery("(max-width: 767px) and (pointer: coarse)");
  return (
    <IconAction label="Download" size={phone ? "icon-touch" : "icon-sm"} asChild>
      <a href={href} download={filename}>
        <Download aria-hidden="true" />
      </a>
    </IconAction>
  );
}
