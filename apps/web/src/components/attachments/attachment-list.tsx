import type { Attachment } from "@substrate/contracts/files/attachments";
import { fileMediaKind } from "@substrate/contracts/files/media";

import type { ReactNode } from "react";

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
import { cn } from "cn";
import { File, FileImage, FileText, Play, Download } from "lucide-react";

function attachmentKind(attachment: Attachment) {
  const media = fileMediaKind(attachment.contentType);
  if (media) return { label: media === "audio" ? "Audio" : "Video", icon: Play };
  if (attachment.contentType.startsWith("image/")) return { label: "Image", icon: FileImage };
  if (attachment.contentType === "text/markdown" || /\.md$/i.test(attachment.filename))
    return { label: "Markdown", icon: FileText };
  if (attachment.contentType === "application/pdf") return { label: "PDF", icon: FileText };
  if (attachment.contentType.startsWith("text/")) return { label: "Text", icon: FileText };
  return { label: "File", icon: File };
}

export function AttachmentList({
  attachments,
  href,
  playbackHref,
  renderActions,
  compact = false,
}: {
  attachments: Attachment[];
  href: (attachment: Attachment) => string;
  playbackHref: (attachment: Attachment) => string;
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
        const AttachmentLink = media ? MediaPreviewLink : "a";
        const { label, icon: Icon } = attachmentKind(attachment);
        return (
          <Item
            key={attachment.id}
            asChild
            variant="outline"
            size={compact ? "xs" : "default"}
            className={cn("group/row min-w-0 flex-nowrap", compact && "w-full max-w-md")}
          >
            <li>
              <AttachmentLink
                filename={media ? attachment.filename : undefined}
                contentType={media ? attachment.contentType : undefined}
                {...(media ? { playbackHref: playbackHref(attachment) } : {})}
                href={href(attachment)}
                download={media ? undefined : attachment.filename}
                aria-label={`${media ? "Play" : "Download"} ${attachment.filename}`}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <ItemMedia
                  variant="icon"
                  className={media ? "translate-y-0! self-center!" : undefined}
                >
                  {media ? (
                    <span className="flex size-11 items-center justify-center rounded-lg bg-muted">
                      <Icon aria-hidden="true" className="size-5 fill-current" />
                    </span>
                  ) : (
                    <Icon aria-hidden="true" className="text-muted-foreground" />
                  )}
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="max-w-full">
                    <span className="truncate">{attachment.filename}</span>
                  </ItemTitle>
                  <ItemDescription>
                    {label}
                    {media && ` · ${attachment.contentType.split("/")[1]!.toUpperCase()}`}
                    {" · "}
                    {attachment.size < 1024
                      ? `${attachment.size} B`
                      : `${Math.ceil(attachment.size / 1024)} KiB`}{" "}
                    {media ? <br /> : "· "}
                    Unscanned file
                  </ItemDescription>
                </ItemContent>
                {!media && (
                  <ItemActions>
                    <Download aria-hidden="true" className="size-4 text-muted-foreground" />
                  </ItemActions>
                )}
              </AttachmentLink>
              {media && (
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
