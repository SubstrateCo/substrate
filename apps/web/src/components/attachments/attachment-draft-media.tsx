import { fileMediaKind, imagePreviewType } from "@substrate/contracts/files/media";

import { useEffect, useState } from "react";

import { ImageViewer } from "./image-viewer";
import { MediaPlayer } from "./media-player";
import { MediaPreviewLink } from "./media-preview";
import { Image } from "@/components/ui/image";
import { ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { usePhone } from "@/hooks/media/use-media-query";
import { cn } from "cn";
import { AudioLines, FileText, Play } from "lucide-react";

export function AttachmentDraftMedia({ file, compact = false }: { file: File; compact?: boolean }) {
  const image = imagePreviewType(file.type, file.name);
  const media = fileMediaKind(file.type);
  const [src, setSrc] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const phone = usePhone();
  useEffect(() => {
    if ((!image && !media) || media === "audio") return;
    const url = URL.createObjectURL(file);
    // oxlint-disable-next-line react/set-state-in-effect -- Bind this browser resource after commit so abandoned renders cannot leak blob URLs; effect cleanup releases it.
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file, image, media]);

  const fallback = <FileText aria-hidden="true" className="text-muted-foreground" />;
  if (media === "audio")
    return (
      <ItemMedia variant="icon">
        <AudioLines aria-hidden="true" />
      </ItemMedia>
    );
  if (src && media)
    return (
      <ItemMedia variant="icon">
        <MediaPreviewLink
          href={src}
          playbackHref={src}
          filename={file.name}
          contentType={file.type}
          aria-label={`Play ${file.name}`}
          className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Play aria-hidden="true" />
        </MediaPreviewLink>
      </ItemMedia>
    );
  if (phone && src && image)
    return (
      <>
        <span className="grid size-12 shrink-0">
          <Pressable
            type="button"
            aria-label={`Preview ${file.name}`}
            onClick={() => setPreviewOpen(true)}
          >
            <span className="block size-full overflow-hidden rounded-md">
              <Image src={src} alt="" layout="fill" fit="cover" fallback={fallback} />
            </span>
          </Pressable>
        </span>
        {previewOpen && (
          <ImageViewer
            attachment={{
              id: `${file.name}:${file.lastModified}`,
              filename: file.name,
              contentType: file.type,
            }}
            src={src}
            href={src}
            onClose={() => setPreviewOpen(false)}
          />
        )}
      </>
    );
  return (
    <ItemMedia variant="icon">
      <span
        className={cn(
          "flex items-center justify-center overflow-hidden rounded-md",
          (compact || image) && "size-full",
        )}
      >
        <Image
          src={src}
          alt={`Preview of ${file.name}`}
          loading="eager"
          layout="fill"
          fit="contain"
          fallback={fallback}
        />
      </span>
    </ItemMedia>
  );
}

export function AudioDraftPreview({ file }: { file: File }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    // oxlint-disable-next-line react/set-state-in-effect -- Release this preview's blob URL when its file changes or the draft is removed.
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <MediaPlayer src={src} filename={file.name} contentType={file.type} /> : null;
}
