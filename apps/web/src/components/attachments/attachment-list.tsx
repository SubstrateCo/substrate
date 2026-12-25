import type { Attachment } from "@substrate/contracts/files/attachments";
import { isMarkdownFile } from "@substrate/contracts/files/markdown";
import { fileMediaKind } from "@substrate/contracts/files/media";

import type { ReactNode } from "react";

import { MarkdownPreviewLink, type TextPreview } from "./markdown-preview";
import { MediaPreviewLink } from "./media-preview";
import { IconAction } from "@/components/feedback/actions/icon-action";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { formatFileSize } from "@/lib/files/format-size";
import { cn } from "cn";
import { Download, File, FileImage, FileText, Play } from "lucide-react";

function attachmentKind(attachment: Attachment) {
  const media = fileMediaKind(attachment.contentType);
  if (media) return { label: media === "audio" ? "Audio" : "Video", icon: Play };
  if (attachment.contentType.startsWith("image/")) return { label: "Image", icon: FileImage };
  if (isMarkdownFile(attachment.contentType, attachment.filename))
    return { label: "Markdown", icon: FileText };
  if (attachment.contentType === "application/pdf") return { label: "PDF", icon: FileText };
  if (attachment.contentType.startsWith("text/")) return { label: "Text", icon: FileText };
  return { label: "File", icon: File };
}

export function AttachmentList({
  attachments,
  href,
  playbackHref,
  loadTextPreview,
  renderActions,
  compact = false,
}: {
  attachments: Attachment[];
  href: (attachment: Attachment) => string;
  playbackHref: (attachment: Attachment) => string;
  loadTextPreview?: (attachment: Attachment, signal: AbortSignal) => Promise<TextPreview>;
  renderActions?: (attachment: Attachment) => ReactNode;
  compact?: boolean;
}) {
  if (!attachments.length) return null;
  return (
    <ul
      aria-label="Attachments"
      className={cn("my-2", compact ? "flex flex-wrap gap-1" : "grid max-w-md gap-2")}
    >
      {attachments.map((attachment) => {
        const media = fileMediaKind(attachment.contentType);
        const markdown =
          isMarkdownFile(attachment.contentType, attachment.filename) && !!loadTextPreview;
        let action = "Download";
        if (media) action = "Play";
        else if (markdown) action = "Preview";
        const { label, icon: Icon } = attachmentKind(attachment);
        const subtype = attachment.contentType.split("/")[1];
        const linkProps = {
          href: href(attachment),
          download: media || markdown ? undefined : attachment.filename,
          "aria-label": `${action} ${attachment.filename}`,
          className:
            "flex min-w-0 flex-1 items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        };
        const body = (
          <>
            <ItemMedia variant="icon">
              {media ? (
                <span className="flex size-11 items-center justify-center rounded-lg bg-muted">
                  <Icon aria-hidden="true" className="size-5 fill-current" />
                </span>
              ) : (
                <Icon aria-hidden="true" className="text-muted-foreground" />
              )}
            </ItemMedia>
            <ItemContent>
              <div className="flex min-w-0">
                <ItemTitle>
                  <span className="truncate">{attachment.filename}</span>
                </ItemTitle>
              </div>
              <ItemDescription>
                {label}
                {media && subtype && ` · ${subtype.toUpperCase()}`}
                {" · "}
                {formatFileSize(attachment.size)}
              </ItemDescription>
            </ItemContent>
            {!media && !markdown && (
              <ItemActions>
                <Download aria-hidden="true" className="size-4 text-muted-foreground" />
              </ItemActions>
            )}
          </>
        );
        let link: ReactNode;
        if (media)
          link = (
            <MediaPreviewLink
              {...linkProps}
              filename={attachment.filename}
              contentType={attachment.contentType}
              playbackHref={playbackHref(attachment)}
            >
              {body}
            </MediaPreviewLink>
          );
        else if (markdown)
          link = (
            <MarkdownPreviewLink
              {...linkProps}
              filename={attachment.filename}
              loadPreview={(signal) => loadTextPreview(attachment, signal)}
            >
              {body}
            </MarkdownPreviewLink>
          );
        else link = <a {...linkProps}>{body}</a>;
        return (
          <Item
            key={attachment.id}
            asChild
            variant="outline"
            size={compact ? "xs" : "default"}
            wrap="never"
            mediaAlignment={media ? "center" : "auto"}
          >
            <li className={cn("group/row min-w-0", compact && "w-full max-w-md")}>
              {link}
              {(media || markdown) && (
                <ItemActions>
                  <IconAction label={`Download ${attachment.filename}`} asChild>
                    <a href={href(attachment)} download={attachment.filename}>
                      <Download aria-hidden="true" />
                    </a>
                  </IconAction>
                </ItemActions>
              )}
              {renderActions && <ItemActions>{renderActions(attachment)}</ItemActions>}
            </li>
          </Item>
        );
      })}
    </ul>
  );
}
