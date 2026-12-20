import { imagePreviewType } from "@substrate/contracts/files/media";

import { useRef, useState, type ChangeEvent } from "react";

import {
  AttachmentDraftMedia,
  AudioDraftPreview,
} from "@/components/attachments/attachment-draft-media";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { ControlTarget } from "@/components/ui/control-target";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { usePhone } from "@/hooks/media/use-media-query";
import type { AttachmentDraft, AttachmentUploads } from "@/queries/files/use-attachment-uploads";
import { cn } from "cn";
import { Camera, FolderOpen, Images, Paperclip, RefreshCw, X } from "lucide-react";

export function AttachFilesButton({
  onFiles,
  disabled,
  iconOnly = false,
  compact = false,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  iconOnly?: boolean;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const phone = usePhone();
  const [open, setOpen] = useState(false);

  const selected = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length) onFiles(files);
  };

  const labelledSize = compact ? "xs" : "sm";
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        aria-label="Choose attachment files"
        disabled={disabled}
        onChange={selected}
      />
      <IconAction
        label="Attach files"
        type="button"
        size={iconOnly ? "icon-sm" : labelledSize}
        disabled={disabled}
        onClick={() => (phone ? setOpen(true) : input.current?.click())}
      >
        <Paperclip />
        {!iconOnly && "Attach files"}
      </IconAction>
      {phone && (
        <>
          <input
            hidden
            type="file"
            ref={photos}
            accept="image/*,video/*"
            multiple
            onChange={selected}
            disabled={disabled}
          />
          <input
            hidden
            type="file"
            ref={camera}
            accept="image/*"
            capture="environment"
            onChange={selected}
            disabled={disabled}
          />
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent aria-describedby={undefined}>
              <DialogHeader>
                <DialogTitle>Attach files</DialogTitle>
              </DialogHeader>
              <div className="grid gap-1 px-2 pb-3">
                {[
                  { label: "Photos and videos", Icon: Images, source: photos },
                  { label: "Take a photo", Icon: Camera, source: camera },
                  { label: "Browse files", Icon: FolderOpen, source: input },
                ].map(({ label, Icon, source }) => (
                  <Button
                    key={label}
                    type="button"
                    variant="ghost"
                    size="lg"
                    disabled={disabled}
                    onClick={() => {
                      source.current?.click();
                      setOpen(false);
                    }}
                  >
                    {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
                    <span className="flex w-full min-w-0 items-center gap-[inherit]">
                      <Icon />
                      {label}
                    </span>
                  </Button>
                ))}
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}

function uploadStatus(item: AttachmentDraft) {
  if (item.status === "ready") return "Ready to attach";
  if (item.status === "failed") return "Upload failed. Try again.";
  return item.progress === 100 ? "Finishing upload" : `Uploading ${item.progress}%`;
}

export function AttachmentDraftList({
  uploads,
  disabled,
  compact = false,
}: {
  uploads: AttachmentUploads;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <>
      {!!uploads.items.length && (
        <ul
          aria-label="Selected attachments"
          tabIndex={compact ? 0 : undefined}
          className={
            compact
              ? cn(
                  "flex w-full min-w-0 items-start gap-2 overflow-x-auto overscroll-x-contain px-3 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  !uploads.items.some((item) => item.file.type.startsWith("audio/")) && "h-20",
                )
              : "grid gap-2"
          }
        >
          {uploads.items.map((item) => {
            const status = uploadStatus(item);
            let mediaSize: "default" | "compact" | "preview" = "default";
            if (compact) mediaSize = "compact";
            else if (imagePreviewType(item.file.type, item.file.name)) mediaSize = "preview";
            return (
              <li
                key={item.id}
                className={cn(
                  "min-w-0",
                  compact && "max-w-full shrink-0",
                  compact && (item.file.type.startsWith("audio/") ? "w-96" : "w-64"),
                )}
              >
                <Item variant="outline" size="xs" wrap="never" mediaSize={mediaSize}>
                  <AttachmentDraftMedia file={item.file} compact={compact} />
                  <ItemContent>
                    <div className="flex min-w-0">
                      <ItemTitle>
                        <span className="truncate">
                          {item.file.name.startsWith("Voice note ") ? "Voice note" : item.file.name}
                        </span>
                      </ItemTitle>
                    </div>
                    <ItemDescription role="status">
                      {compact ? <span className="block truncate">{status}</span> : status}
                    </ItemDescription>
                    {item.file.type.startsWith("audio/") && <AudioDraftPreview file={item.file} />}
                  </ItemContent>
                  <ControlTarget asChild mode="phone-icons">
                    <ItemActions>
                      {item.status === "failed" && (
                        <IconAction
                          type="button"
                          label={`Retry ${item.file.name}`}
                          disabled={disabled}
                          onClick={() => uploads.retry(item.id)}
                        >
                          <RefreshCw />
                        </IconAction>
                      )}
                      <IconAction
                        type="button"
                        label={`Remove ${item.file.name}`}
                        disabled={disabled}
                        onClick={() => uploads.remove(item.id)}
                      >
                        <X />
                      </IconAction>
                    </ItemActions>
                  </ControlTarget>
                </Item>
              </li>
            );
          })}
        </ul>
      )}
      <FormMessage error={uploads.error} />
    </>
  );
}
