import { useId, type ReactNode } from "react";

import { configurationSections, type AgentSection } from "./configuration-sections";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { GroupTitle } from "@/components/layout/settings-section";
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
    <Input
      type="search"
      aria-label={`Search ${label}`}
      placeholder={`Search ${count} ${label}`}
      className="min-w-0 flex-1 sm:w-72 sm:flex-none"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function ConfigurationList({
  title,
  description,
  label,
  children,
}: {
  title?: string;
  description?: string;
  label?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
      {title && <GroupTitle id={`${id}-title`} title={title} description={description} />}
      <ul
        aria-label={label}
        aria-labelledby={title ? `${id}-title` : undefined}
        className="grid divide-y border-y"
      >
        {children}
      </ul>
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
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3">
      <GroupTitle id={`${id}-title`} title={title} description={description} />
      <Collapsible asChild>
        <div className="group/builtin grid min-w-0 gap-3">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="disclosure"
              size="xs"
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
    </section>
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
      <Item className="group/row flex-nowrap">
        {picture && <ItemMedia variant="icon">{picture}</ItemMedia>}
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full wrap-anywhere">
            {mono ? <code>{name}</code> : name}
          </ItemTitle>
          <ItemDescription className="wrap-anywhere">{detail}</ItemDescription>
        </ItemContent>
        {actions && <ItemActions>{actions}</ItemActions>}
      </Item>
    </li>
  );
}

function CatalogRowLoading({ picture }: { picture: boolean }) {
  return (
    <CatalogRow
      picture={picture && <Skeleton className="size-4 shrink-0" />}
      name={<SkeletonText width="9rem" />}
      detail={<SkeletonText width="15rem" />}
    />
  );
}

export function ConfigurationListLoading({ section }: { section: AgentSection }) {
  const copy = configurationSections[section];
  return (
    <ConfigurationList title={copy.listTitle} description={copy.description}>
      <CatalogRowLoading picture={section === "mcps"} />
      <CatalogRowLoading picture={section === "mcps"} />
    </ConfigurationList>
  );
}

function unavailableTitle(homeDeviceName: string | undefined) {
  if (homeDeviceName) return `Edit on ${homeDeviceName}`;
  return "Choose a home desktop in run settings";
}

export function ConfigurationStatus({
  available,
  homeDeviceName,
  section,
  pending,
  error,
  onRetry,
}: {
  available: boolean;
  homeDeviceName?: string;
  section: AgentSection;
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  if (!available)
    return (
      <ContentNotice variant="inline" icon={Laptop} title={unavailableTitle(homeDeviceName)} />
    );
  if (error)
    return (
      <ErrorState variant="compact" title="Couldn’t read this agent’s files" onRetry={onRetry} />
    );
  if (pending)
    return (
      <div role="status" aria-label="Reading the agent’s files">
        <div aria-hidden="true">
          <ConfigurationListLoading section={section} />
        </div>
      </div>
    );
  return null;
}
