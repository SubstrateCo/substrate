import { fileMediaKind, imagePreviewType } from "@substrate/contracts/files/media";

import { useEffect, useState } from "react";

import { MediaPreviewLink } from "./media-preview";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useMinWidth } from "@/hooks/use-min-width";
import { cn } from "cn";
import { FileText, Play } from "lucide-react";

export function AttachmentDraftMedia({ file, compact = false }: { file: File; compact?: boolean }) {
  const image = imagePreviewType(file.type, file.name);
  const [src, setSrc] = useState<string | null>(null);
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
  useEffect(() => {
    if (!image && !fileMediaKind(file.type)) return;
    const url = URL.createObjectURL(file);
    // oxlint-disable-next-line react/set-state-in-effect -- Bind this browser resource after commit so abandoned renders cannot leak blob URLs; effect cleanup releases it.
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file, image]);

  const fallback = <FileText aria-hidden="true" className="text-muted-foreground" />;
  if (src && fileMediaKind(file.type))
    return (
      <ItemMedia variant="icon" size={compact ? "compact" : "default"}>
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
      <Dialog>
        <span className="grid size-12 shrink-0">
          <DialogTrigger asChild>
            <Pressable type="button" aria-label={`Preview ${file.name}`}>
              <span className="block size-full overflow-hidden rounded-md">
                <Image src={src} alt="" layout="fill" fit="cover" fallback={fallback} />
              </span>
            </Pressable>
          </DialogTrigger>
        </span>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>
              <span className="block truncate">{file.name}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="grid min-h-0 grid-rows-1 items-stretch">
            <Image
              src={src}
              alt={`Preview of ${file.name}`}
              layout="fluid"
              fit="contain"
              fallback={fallback}
            />
          </div>
        </DialogContent>
      </Dialog>
    );
  let size: "default" | "compact" | "preview" = "default";
  if (compact) size = "compact";
  else if (image) size = "preview";
  return (
    <ItemMedia variant="icon" size={size}>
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
