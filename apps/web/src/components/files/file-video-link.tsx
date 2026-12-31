import type { LibraryRecord } from "@substrate/contracts/files/library";
import { videoContentType } from "@substrate/contracts/files/media";

import type { ReactNode } from "react";

import { fileDownloadUrl, filePlaybackUrl } from "@/api/files/library";
import { MediaPreviewLink } from "@/components/attachments/media-preview";
import { cn } from "cn";
import { CirclePlay } from "lucide-react";

export function FileVideoLink({
  organizationId,
  item,
  tile = false,
  compact = false,
  children,
}: {
  organizationId: string;
  item: LibraryRecord;
  tile?: boolean;
  compact?: boolean;
  children?: ReactNode;
}) {
  const type = item.entityType === "file" && videoContentType(item.contentType, item.name);
  if (!type) return children;
  return (
    <MediaPreviewLink
      href={fileDownloadUrl(organizationId, item.entityId)}
      playbackHref={filePlaybackUrl(organizationId, item.entityId)}
      filename={item.name}
      contentType={type}
      autoPlay
      aria-label={`Play ${item.name}`}
      className={cn(
        "relative z-10 flex shrink-0 items-center justify-center rounded-lg bg-inset text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
        tile && "size-full rounded-b-none focus-visible:ring-inset",
        !tile && (compact ? "size-6" : "size-8"),
      )}
    >
      <CirclePlay aria-hidden="true" className={tile ? "size-8" : "size-5"} />
    </MediaPreviewLink>
  );
}
