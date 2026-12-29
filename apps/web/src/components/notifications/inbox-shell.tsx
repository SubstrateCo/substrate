import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { navigateInboxRows } from "./inbox-model";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RecordSection } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { ArrowRight, ArrowUpRight } from "lucide-react";

type FrameProps = {
  loading: boolean;
  loadingLabel: string;
  failed: boolean;
  errorTitle: string;
  errorDescription?: string;
  stale?: string;
  empty: boolean;
  emptyState: ReactNode;
  onRetry?: () => void;
  width?: "full" | "reading";
  footer?: ReactNode;
  children: ReactNode;
};

export function InboxSectionFrame({
  loading,
  loadingLabel,
  failed,
  errorTitle,
  errorDescription,
  stale,
  empty,
  emptyState,
  onRetry,
  width = "full",
  footer,
  children,
}: FrameProps) {
  if (loading) return <LoadingState label={loadingLabel} variant="compact" />;
  if (failed)
    return <ErrorState title={errorTitle} description={errorDescription} onRetry={onRetry} />;
  return (
    <div
      className={cn(
        "w-full min-w-0",
        width === "reading" ? "mx-auto max-w-3xl gap-6" : "gap-4",
        empty ? "flex flex-1 flex-col" : "grid content-start",
      )}
    >
      {stale && <StaleNotice title={stale} onRetry={onRetry} />}
      {empty ? emptyState : children}
      {footer}
    </div>
  );
}

export function InboxGroups<T>({
  label,
  groups,
  counted,
  children,
}: {
  label: string;
  groups: { label: string; items: T[] }[];
  counted?: boolean;
  children: (item: T) => ReactNode;
}) {
  return (
    <section aria-label={label} className="grid min-w-0 gap-6" onKeyDown={navigateInboxRows}>
      {groups.map((group) => (
        <RecordSection
          key={group.label}
          title={group.label}
          count={counted ? group.items.length : undefined}
        >
          <ul aria-label={group.label} className="grid min-w-0 gap-px">
            {group.items.map(children)}
          </ul>
        </RecordSection>
      ))}
    </section>
  );
}

export function InboxLinkButton({
  link,
  label,
  variant = "outline",
  arrow = "up-right",
}: {
  link: LinkProps;
  label: string;
  variant?: "outline" | "ghost";
  arrow?: "up-right" | "right";
}) {
  const Arrow = arrow === "right" ? ArrowRight : ArrowUpRight;
  return (
    <Button variant={variant} size="sm" asChild>
      <Link {...link}>
        {label} <Arrow aria-hidden="true" />
      </Link>
    </Button>
  );
}

export function InboxLoadMore({
  hasMore,
  loading,
  disabled,
  label,
  onMore,
  align = "center",
}: {
  hasMore: boolean;
  loading: boolean;
  disabled: boolean;
  label: string;
  onMore: () => void;
  align?: "center" | "start";
}) {
  if (!hasMore) return null;
  return (
    <div className={align === "center" ? "flex justify-self-center" : "flex shrink-0 self-start"}>
      <PendingButton
        variant="ghost"
        size="sm"
        pending={loading}
        disabled={disabled}
        onClick={onMore}
      >
        {label}
      </PendingButton>
    </div>
  );
}
