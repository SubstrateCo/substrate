import { useEffect, useRef, type ReactNode } from "react";

import { IconAction } from "@/components/feedback/icon-action";
import { PageHeader } from "@/components/layout/page-header";
import { PageAside, useAsideCovers } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";

export function ThreadPaneFrame({
  conversationLabel,
  onClose,
  children,
  actions,
}: {
  conversationLabel: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const covers = useAsideCovers();
  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    if (covers) close.current?.focus();
  }, [covers]);
  return (
    <PageAside aria-label="Thread" animate={false}>
      <PageHeader
        variant="pane"
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            Thread
            <Button variant="link" size="xs" className="min-w-0" onClick={onClose}>
              <span className="truncate font-normal text-muted-foreground">
                {conversationLabel}
              </span>
            </Button>
          </span>
        }
        actions={
          <>
            {actions}
            <IconAction label="Close thread" ref={close} onClick={onClose}>
              <X />
            </IconAction>
          </>
        }
      />
      {children}
    </PageAside>
  );
}
