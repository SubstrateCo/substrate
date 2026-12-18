import { useQuery } from "@tanstack/react-query";

import type { ComponentProps } from "react";

import { AttachmentPreviewLink } from "./attachment-preview-link";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { queryKeys } from "@/queries/keys";

export type TextPreview = { text: string; truncated: boolean };
export type LoadTextPreview = (signal: AbortSignal) => Promise<TextPreview>;

export function MarkdownPreview({ text, truncated }: TextPreview) {
  return (
    <div className="min-w-0 space-y-4">
      <MessageMarkdown body={text} linkPreviews={false} />
      {truncated && (
        <p className="text-xs text-muted-foreground">Preview truncated. Download the full file.</p>
      )}
    </div>
  );
}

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
  return (
    <AttachmentPreviewLink
      {...props}
      href={href}
      filename={filename}
      renderPreview={() => <MarkdownPreviewContent href={href} loadPreview={loadPreview} />}
    >
      {children}
    </AttachmentPreviewLink>
  );
}

function MarkdownPreviewContent({
  href,
  loadPreview,
}: {
  href: string;
  loadPreview: LoadTextPreview;
}) {
  const { organizationId } = useWorkspaceScope();
  const preview = useQuery({
    queryKey: queryKeys.attachmentTextPreview(organizationId, href),
    queryFn: ({ signal }) => loadPreview(signal),
    gcTime: 0,
  });
  return (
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
  );
}
