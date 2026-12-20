import { useLayoutEffect, useRef, useState } from "react";

import { CopyButton } from "@/components/feedback/actions/copy-button";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "cn";
import { ArrowUpRight, X } from "lucide-react";

export function TranscriptText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const paragraph = useRef<HTMLParagraphElement | null>(null);
  useLayoutEffect(() => {
    const element = paragraph.current;
    if (!element) return;
    const measure = () =>
      setClipped(
        text.length > (expanded ? 1200 : 360) || element.scrollHeight > element.clientHeight,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);
  if (!text) return <p className="text-sm text-muted-foreground">No speech detected.</p>;
  const long = text.length > 360 || clipped || expanded;
  const excerpt = text.replace(/\s+/gu, " ").slice(0, expanded ? 1200 : 360);
  return (
    <>
      <p
        ref={paragraph}
        className={cn(
          "text-sm/relaxed break-words whitespace-pre-wrap",
          expanded ? "line-clamp-6" : "line-clamp-3",
        )}
      >
        {excerpt}
      </p>
      {long && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="link"
            size="xs"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Show more"}
          </Button>
          <Dialog>
            <DialogTrigger asChild>
              <Button type="button" variant="link" size="xs">
                <ArrowUpRight aria-hidden="true" />
                Open full transcript
              </Button>
            </DialogTrigger>
            <DialogContent
              size="lg"
              showCloseButton={false}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                if (event.target instanceof HTMLElement) event.target.focus();
              }}
            >
              <DialogHeader>
                <div className="flex items-center justify-between gap-2">
                  <DialogTitle>Voice note transcript</DialogTitle>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <CopyButton
                      label="Copy transcript"
                      size="icon-sm"
                      onCopy={() => navigator.clipboard.writeText(text)}
                    />
                    <DialogClose asChild>
                      <IconAction label="Close" type="button">
                        <X aria-hidden="true" />
                      </IconAction>
                    </DialogClose>
                  </div>
                </div>
                <DialogDescription>
                  Transcribed with Hex · Machine-generated. Check the audio for accuracy.
                </DialogDescription>
              </DialogHeader>
              <DialogBody>
                <p className="text-sm/relaxed break-words whitespace-pre-wrap">{text}</p>
              </DialogBody>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </>
  );
}
