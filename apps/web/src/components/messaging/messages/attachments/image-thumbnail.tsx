import type { Attachment } from "@substrate/contracts/files/attachments";

import { useState } from "react";

import { AttachmentList } from "@/components/attachments/attachment-list";
import { imageFileActions } from "@/components/attachments/image-file-actions";
import { ActionContextMenu } from "@/components/layout/action-context-menu";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";

export function ImageThumbnail({
  attachment,
  src,
  href,
  onOpen,
}: {
  attachment: Attachment;
  src: string;
  href: string;
  onOpen: () => void;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  return (
    <div className="aspect-square max-h-64 w-full overflow-hidden rounded-md bg-muted">
      {status === "failed" ? (
        <div className="flex size-full items-center justify-center p-2">
          <AttachmentList attachments={[attachment]} href={() => href} compact />
        </div>
      ) : (
        <ActionContextMenu
          actions={[
            imageFileActions({
              href,
              filename: attachment.filename,
              contentType: attachment.contentType,
              onOpen,
            }),
          ]}
        >
          <Pressable
            onClick={onOpen}
            aria-label={`Preview ${attachment.filename}`}
            className="relative block size-full cursor-zoom-in"
          >
            {status === "loading" && <Skeleton className="absolute inset-0" />}
            <Image
              src={src}
              alt={attachment.filename}
              className="size-full object-contain"
              onLoad={() => setStatus("ready")}
              onError={() => setStatus("failed")}
            />
          </Pressable>
        </ActionContextMenu>
      )}
    </div>
  );
}
