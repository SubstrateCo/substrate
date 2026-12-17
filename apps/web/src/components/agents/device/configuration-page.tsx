import type { UseQueryResult } from "@tanstack/react-query";

import { useId, type ReactNode } from "react";

import { configurationSections, type AgentSection } from "./configuration-sections";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { SettingsList, SettingsSection } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronRight, Laptop } from "lucide-react";

export function ConfigurationSearch({
  label,
  count,
  value,
  onChange,
}: {
  label: string;
  count: number;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex w-full min-w-0 flex-1 sm:w-72 sm:flex-none">
      <Input
        type="search"
        aria-label={`Search ${label}`}
        placeholder={`Search ${count} ${label}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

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
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="disclosure"
              size="sm"
              className="-ml-2 justify-self-start"
              aria-controls={id}
            >
              <ChevronRight
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-data-[state=open]/builtin:rotate-90 motion-reduce:transition-none"
              />
              <span className="group-data-[state=open]/builtin:hidden">Show {items}</span>
              <span className="hidden group-data-[state=open]/builtin:inline">Hide {items}</span>
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent id={id}>{children}</CollapsibleContent>
        </div>
      </Collapsible>
    </SettingsSection>
  );
}

export function CatalogRow({
  picture,
  name,
  detail,
  actions,
  mono,
}: {
  picture?: ReactNode;
  name: ReactNode;
  detail: ReactNode;
  actions?: ReactNode;
  mono?: boolean;
}) {
  return (
    <li>
      <Item className="group/row flex-nowrap max-sm:flex-wrap">
        {picture && <ItemMedia variant="icon">{picture}</ItemMedia>}
        <div className="min-w-0 flex-1 wrap-anywhere max-sm:basis-48">
          <ItemContent>
            <div className="flex min-w-0">
              <ItemTitle>{mono ? <code>{name}</code> : name}</ItemTitle>
            </div>
            <ItemDescription>{detail}</ItemDescription>
          </ItemContent>
        </div>
        {actions && (
          <div className="max-sm:ml-auto max-sm:max-w-full">
            <ItemActions>
              <div className="flex items-center gap-2 max-sm:flex-wrap">{actions}</div>
            </ItemActions>
          </div>
        )}
      </Item>
    </li>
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
  if (!available)
    return (
      <ContentNotice
        variant="compact"
        icon={Laptop}
        title={homeDeviceName ? `Edit on ${homeDeviceName}` : "A home desktop is needed"}
        description={
          homeDeviceName
            ? `Open Substrate on ${homeDeviceName} to view and edit ${section === "mcps" ? "MCP connections" : "this agent’s skills"}. These files stay on that desktop.`
            : "Choose a home desktop in this agent’s “When it runs” settings."
        }
      />
    );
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
