import type { UseQueryResult } from "@tanstack/react-query";

import { useId, type ReactNode } from "react";

import { configurationSections, type AgentSection } from "./configuration-sections";
import { CatalogRow } from "@/components/agents/catalog/catalog-row";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { SettingsList, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronRight, Laptop } from "lucide-react";

/** Desktop-only unavailable, error, and loading states around a local agent resource. */
export function DesktopResourceBoundary(props: {
  available: boolean;
  unavailableTitle: string;
  unavailableDescription?: ReactNode;
  variant?: "compact" | "inline";
  loading?: boolean;
  loadingView?: ReactNode;
  loadingLabel?: string;
  error?: boolean;
  errorTitle?: string;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  const variant = props.variant ?? "compact";
  if (!props.available) {
    return (
      <ContentNotice
        variant={variant}
        icon={Laptop}
        title={props.unavailableTitle}
        description={props.unavailableDescription}
      />
    );
  }
  if (props.error) {
    return (
      <ErrorState
        variant={variant}
        title={props.errorTitle ?? "Couldn't load data"}
        onRetry={props.onRetry}
      />
    );
  }
  if (props.loading) {
    if (props.loadingView) return props.loadingView;
    return variant === "inline" ? (
      <ContentNotice variant="inline" title={props.loadingLabel ?? "Loading…"} />
    ) : (
      <LoadingState label={props.loadingLabel ?? "Loading"} />
    );
  }
  return props.children ?? null;
}

export function BuiltInGroup(props: {
  title: string;
  description: string;
  count: number;
  noun: string;
  children: ReactNode;
}) {
  const id = useId();
  const items = `${props.count} ${props.count === 1 ? props.noun : `${props.noun}s`}`;
  return (
    <SettingsSection title={props.title} description={props.description}>
      <Collapsible asChild>
        <div className="group/builtin grid min-w-0 gap-3">
          <div className="-ml-2 flex justify-self-start">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="disclosure" size="sm" aria-controls={id}>
                <ChevronRight
                  aria-hidden="true"
                  className="transition-transform duration-150 ease-out group-data-[state=open]/builtin:rotate-90 motion-reduce:transition-none"
                />
                <span className="group-data-[state=open]/builtin:hidden">Show {items}</span>
                <span className="hidden group-data-[state=open]/builtin:inline">Hide {items}</span>
              </Button>
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent id={id}>{props.children}</CollapsibleContent>
        </div>
      </Collapsible>
    </SettingsSection>
  );
}

export function ConfigurationStatus(props: {
  available: boolean;
  homeDeviceName?: string;
  section: AgentSection;
  query: Pick<UseQueryResult, "isPending" | "error" | "refetch">;
}) {
  const mcps = props.section === "mcps";
  const copy = configurationSections[props.section];
  const skeletonRow = (
    <CatalogRow
      picture={
        mcps && (
          <div className="size-4 shrink-0">
            <Skeleton />
          </div>
        )
      }
      name={<SkeletonText width="9rem" />}
      detail={<SkeletonText width="15rem" />}
    />
  );
  const fallbackTitle = mcps ? "Desktop connections unavailable" : "A home desktop is needed";
  const instructions = mcps
    ? "to attach connections stored on that desktop."
    : "to view and edit this agent’s skills. These files stay on that desktop.";
  return (
    <DesktopResourceBoundary
      available={props.available}
      unavailableTitle={props.homeDeviceName ? `Edit on ${props.homeDeviceName}` : fallbackTitle}
      unavailableDescription={
        props.homeDeviceName
          ? `Open Substrate on ${props.homeDeviceName} ${instructions}`
          : "Choose a home desktop in this agent’s “When it runs” settings."
      }
      error={!!props.query.error}
      errorTitle={
        mcps ? "Couldn't read this desktop's connections" : "Couldn't read this agent's files"
      }
      onRetry={() => void props.query.refetch()}
      loading={props.query.isPending}
      loadingView={
        <div role="status" aria-label="Reading the agent’s files">
          <div aria-hidden="true">
            <SettingsList title={copy.listTitle} description={copy.description}>
              {skeletonRow}
              {skeletonRow}
            </SettingsList>
          </div>
        </div>
      }
    />
  );
}
