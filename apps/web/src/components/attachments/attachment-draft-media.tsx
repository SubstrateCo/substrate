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

function useObjectUrl(file: File | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const url = file ? URL.createObjectURL(file) : null;
    // oxlint-disable-next-line react/set-state-in-effect -- Bind this browser resource after commit so abandoned renders cannot leak blob URLs; effect cleanup releases it.
    setSrc(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);
  return src;
}

export function AttachmentDraftMedia({ file, compact }: { file: File; compact: boolean }) {
  const media = fileMediaKind(file.type);
  if (media === "audio")
    return (
      <ItemMedia variant="icon">
        <AudioLines aria-hidden="true" />
      </ItemMedia>
    );
  return <DraftPreview file={file} compact={compact} video={!!media} />;
}

function DraftPreview({ file, compact, video }: { file: File; compact: boolean; video: boolean }) {
  const image = imagePreviewType(file.type, file.name);
  const src = useObjectUrl(image || video ? file : null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const phone = usePhone();
  const fallback = <FileText aria-hidden="true" className="text-muted-foreground" />;
  if (src && video)
    return (
      <ItemMedia variant="icon">
        <MediaPreviewLink
          href={src}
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
        <span className="grid size-12 shrink-0 grid-cols-1 grid-rows-1">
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
  const src = useObjectUrl(file);
  return src ? <MediaPlayer src={src} filename={file.name} contentType={file.type} /> : null;
}
