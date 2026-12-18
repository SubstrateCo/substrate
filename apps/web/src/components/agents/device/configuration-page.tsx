import type { UseQueryResult } from "@tanstack/react-query";

import { useId, type ReactNode } from "react";

import { CatalogRow } from "../catalog/catalog-row";
import { configurationSections, type AgentSection } from "./configuration-sections";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { SettingsList, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronRight, Laptop } from "lucide-react";

export function BuiltInGroup({
  title,
  description,
  count,
  noun,
  children,
}: {
  title: string;
  description: string;
  count: number;
  noun: string;
  children: ReactNode;
}) {
  const id = useId();
  const items = `${count} ${count === 1 ? noun : `${noun}s`}`;
  return (
    <SettingsSection title={title} description={description}>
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
          <CollapsibleContent id={id}>{children}</CollapsibleContent>
        </div>
      </Collapsible>
    </SettingsSection>
  );
}

function ConfigurationListLoading({ section }: { section: AgentSection }) {
  const copy = configurationSections[section];
  const row = (
    <CatalogRow
      picture={
        section === "mcps" && (
          <div className="size-4 shrink-0">
            <Skeleton />
          </div>
        )
      }
      name={<SkeletonText width="9rem" />}
      detail={<SkeletonText width="15rem" />}
    />
  );
  return (
    <SettingsList title={copy.listTitle} description={copy.description}>
      {row}
      {row}
    </SettingsList>
  );
}

export function ConfigurationStatus({
  available,
  homeDeviceName,
  section,
  query,
}: {
  available: boolean;
  homeDeviceName?: string;
  section: AgentSection;
  query: Pick<UseQueryResult, "isPending" | "error" | "refetch">;
}) {
  if (!available) {
    const title =
      section === "mcps" ? "Desktop connections unavailable" : "A home desktop is needed";
    const instructions =
      section === "mcps"
        ? "to attach connections stored on that desktop."
        : "to view and edit this agent’s skills. These files stay on that desktop.";
    return (
      <ContentNotice
        variant="compact"
        icon={Laptop}
        title={homeDeviceName ? `Edit on ${homeDeviceName}` : title}
        description={
          homeDeviceName
            ? `Open Substrate on ${homeDeviceName} ${instructions}`
            : "Choose a home desktop in this agent’s “When it runs” settings."
        }
      />
    );
  }
  if (query.error)
    return (
      <ErrorState
        variant="compact"
        title={
          section === "mcps"
            ? "Couldn't read this desktop's connections"
            : "Couldn't read this agent's files"
        }
        onRetry={() => void query.refetch()}
      />
    );
  if (query.isPending)
    return (
      <div role="status" aria-label="Reading the agent’s files">
        <div aria-hidden="true">
          <ConfigurationListLoading section={section} />
        </div>
      </div>
    );
  return null;
}
