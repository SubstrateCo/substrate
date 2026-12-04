import type { Attachment } from "@substrate/contracts/files/attachments";

import { useState } from "react";

import { AttachmentList } from "@/components/attachments/attachment-list";
import { imageFileActions } from "@/components/attachments/image-file-actions";
import { ActionContextMenu } from "@/components/layout/actions/action-context-menu";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";

export type ImageSize = { width: number; height: number };

export function ImageThumbnail({
  attachment,
  src,
  href,
  onOpen,
  onSize,
}: {
  attachment: Attachment;
  src: string;
  href: string;
  onOpen: () => void;
  onSize: (size: ImageSize | null) => void;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  if (status === "failed")
    return <AttachmentList attachments={[attachment]} href={() => href} compact />;
  return (
    <div className="w-fit max-w-full overflow-hidden rounded-md bg-muted">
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
          className="relative block w-fit max-w-full cursor-zoom-in"
        >
          {status === "loading" && <Skeleton className="absolute inset-0" />}
          <Image
            src={src}
            alt={attachment.filename}
            className="block h-auto max-h-64 w-auto max-w-full object-contain"
            onLoad={(event) => {
              setStatus("ready");
              onSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }}
            onError={() => {
              setStatus("failed");
              onSize(null);
            }}
          />
        </Pressable>
      </ActionContextMenu>
    </div>
  );
}
