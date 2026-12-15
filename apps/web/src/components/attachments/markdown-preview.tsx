import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";

export type TextPreview = { text: string; truncated: boolean };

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
