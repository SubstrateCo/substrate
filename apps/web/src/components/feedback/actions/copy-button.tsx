import { useMutation } from "@tanstack/react-query";

import { useEffect, useId, useState, type ComponentProps } from "react";

import { ActionTooltip } from "./action-tooltip";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

export function CopyButton({
  onCopy,
  label,
  successMessage = "Copied",
  errorMessage = "Couldn’t copy",
  size,
  touchTarget,
  grouped = false,
  labelled = false,
}: {
  onCopy: () => void | Promise<void>;
  label: string;
  successMessage?: string;
  errorMessage?: string;
  size: NonNullable<ComponentProps<typeof Button>["size"]>;
  touchTarget?: ComponentProps<typeof Button>["touchTarget"];
  grouped?: boolean;
  labelled?: boolean;
}) {
  const toastId = useId();
  const [copied, setCopied] = useState(false);
  const copy = useMutation({
    mutationFn: async () => onCopy(),
    onSuccess: () => {
      toast.dismiss(toastId);
      setCopied(true);
    },
    onError: () => toast.error(errorMessage, { id: toastId }),
  });
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const button = (
    <Button
      type="button"
      size={size}
      touchTarget={touchTarget}
      variant="ghost"
      aria-label={label}
      aria-busy={copy.isPending}
      onClick={() => {
        if (!copy.isPending && !copied) copy.mutate();
      }}
    >
      <span aria-hidden="true" className="relative inline-grid shrink-0 place-items-center">
        <Copy
          data-copy-icon="copy"
          className={cn(
            "col-start-1 row-start-1 transition duration-150 ease-out motion-reduce:transition-none",
            copied ? "scale-75 opacity-0" : "scale-100 opacity-100",
          )}
        />
        <Check
          data-copy-icon="check"
          className={cn(
            "col-start-1 row-start-1 transition duration-150 ease-out motion-reduce:transition-none",
            copied ? "scale-100 opacity-100" : "scale-75 opacity-0",
          )}
        />
      </span>
      {labelled && label}
    </Button>
  );

  const content = (
    <>
      <ActionTooltip label={label}>{button}</ActionTooltip>
      <span role="status" className="sr-only">
        {copied && successMessage}
      </span>
    </>
  );
  return grouped ? (
    content
  ) : (
    <span className="inline-flex min-w-0 items-center gap-2">{content}</span>
  );
}
