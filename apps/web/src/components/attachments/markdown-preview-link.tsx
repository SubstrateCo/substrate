import { useQuery } from "@tanstack/react-query";

import { useState, type ComponentProps } from "react";

import {
  AttachmentViewerContent,
  AttachmentViewerHeader,
  AttachmentViewerFooter,
  AttachmentViewerDownload,
} from "./attachment-viewer";
import { MarkdownPreview, type TextPreview } from "./markdown-preview";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { Dialog } from "@/components/ui/dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { queryKeys } from "@/queries/keys";

export type LoadTextPreview = (signal: AbortSignal) => Promise<TextPreview>;

export function MarkdownPreviewLink({
  filename,
  href,
  loadPreview,
  children,
  ...props
}: ComponentProps<"a"> & {
  filename: string;
  href: string;
  loadPreview: LoadTextPreview;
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
        <MarkdownPreviewDialog
          filename={filename}
          href={href}
          loadPreview={loadPreview}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function MarkdownPreviewDialog({
  filename,
  href,
  loadPreview,
  onClose,
}: {
  filename: string;
  href: string;
  loadPreview: LoadTextPreview;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const preview = useQuery({
    queryKey: queryKeys.attachmentTextPreview(organizationId, href),
    queryFn: ({ signal }) => loadPreview(signal),
    gcTime: 0,
  });
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <AttachmentViewerContent aria-describedby={undefined}>
        <AttachmentViewerHeader filename={filename} closeLabel="Close attachment viewer" />
        <div className="relative min-h-0 flex-1 overflow-auto overscroll-contain px-6 py-4">
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Rebind typeset aliases to the viewer's local theme tokens, not the root theme. No new color values. */}
          <div className="mx-auto w-full max-w-3xl [--color-border:var(--border)] [--color-foreground:var(--foreground)] [--color-muted-foreground:var(--muted-foreground)] [--color-muted:var(--muted)] [--color-primary:var(--primary)] [--color-ring:var(--ring)]">
            <ResourceBoundary
              state={resourceState(preview)}
              name="preview"
              onRetry={() => void preview.refetch()}
            >
              {(data) => <MarkdownPreview {...data} />}
            </ResourceBoundary>
          </div>
        </div>
        <AttachmentViewerFooter>
          <div className="ml-auto flex gap-0.5">
            <AttachmentViewerDownload href={href} filename={filename} />
          </div>
        </AttachmentViewerFooter>
      </AttachmentViewerContent>
    </Dialog>
  );
}
