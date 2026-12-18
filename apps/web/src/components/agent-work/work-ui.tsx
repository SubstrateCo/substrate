import type { AgentAvatarCode, AgentRunSettings } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import { createContext, useContext, type ComponentProps, type ReactNode } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { LabeledField } from "@/components/forms/labeled-field";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { Property, PropertyList } from "@/components/layout/record-section";
import { SettingsList } from "@/components/layout/settings";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Item, ItemContent } from "@/components/ui/item";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import type { WorkStatus, WorkTone } from "@/lib/agent-work/status";
import { listPhase } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { cn } from "cn";
import {
  Check,
  ChevronRight,
  CircleAlert,
  Hand,
  Minus,
  Pencil,
  Square,
  Trash2,
  type LucideIcon,
} from "lucide-react";

const indicatorTones = { working: "bg-primary", attention: "bg-warning" };
const indicatorLabels = { working: "Agent is working", attention: "Agent needs you" };

export function WorkIndicator({
  tone,
  label,
  compact = false,
}: {
  tone: WorkTone;
  label?: string;
  compact?: boolean;
}) {
  if (tone !== "working" && tone !== "attention") return null;
  const text = label ?? indicatorLabels[tone];
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn(
        "absolute rounded-full border",
        compact
          ? "-right-0.5 -bottom-0.5 size-2.5 border-sidebar"
          : "right-0 bottom-0 size-1/3 min-h-2 min-w-2 border-surface",
        indicatorTones[tone],
      )}
    />
  );
}

const statusTones: Record<WorkStatus["tone"], { tone: TagTone; icon?: LucideIcon }> = {
  working: { tone: "working" },
  done: { tone: "success", icon: Check },
  failed: { tone: "destructive", icon: CircleAlert },
  attention: { tone: "warning", icon: Hand },
  idle: { tone: "default", icon: Square },
  muted: { tone: "default", icon: Minus },
};

export function WorkStatusTag({ status }: { status: WorkStatus }) {
  const { tone, icon: Icon } = statusTones[status.tone];
  return (
    <Tag
      tone={tone}
      icon={Icon && <Icon aria-hidden="true" className="size-3 shrink-0" />}
      className="tabular-nums"
    >
      <span className="truncate">{status.label}</span>
    </Tag>
  );
}

export function AttentionAgentAvatar({
  avatar,
  name,
}: {
  avatar: AgentAvatarCode | null;
  name: string;
}) {
  return (
    <ActionTooltip label={name}>
      <span role="img" aria-label={name} className="inline-flex shrink-0">
        <ActorAvatar actor={actorIdentity({ type: "agent", name, avatar })} size="sm" />
      </span>
    </ActionTooltip>
  );
}

export function TechnicalDetails({ children }: { children: string }) {
  return (
    <Collapsible asChild>
      <div className="group/details min-w-0">
        <span className="-ml-2 inline-flex">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" size="xs">
              <ChevronRight
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-data-[state=open]/details:rotate-90 motion-reduce:transition-none"
              />
              Technical details
            </Button>
          </CollapsibleTrigger>
        </span>
        <CollapsibleContent>
          <div className="mt-1.5">
            <CodeBlock size="sm" variant="muted" wrap viewport="compact">
              <CodeBlockContent>{children}</CodeBlockContent>
            </CodeBlock>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

const SourceSettings = createContext<AgentRunSettings | undefined>(undefined);

export function SourceWarnings({ agentId, children }: { agentId: string; children: ReactNode }) {
  const { userId } = useWorkspaceScope();
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  return (
    <SourceSettings value={catalog.data?.runSettings.find((row) => row.agentId === agentId)}>
      {children}
    </SourceSettings>
  );
}

export function SourceWarning({
  source,
}: {
  source: "schedule" | "watch" | "follow" | "instruction";
}) {
  const device = useContext(SourceSettings)?.homeDevice;
  if (!device?.backgroundPaused) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Background activity is paused on {device.name}. Resume it in Running to start this {source}.
    </p>
  );
}

export function ActionError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
      <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      {message}
    </p>
  );
}

export type PropertyRow = readonly [label: string, value: ReactNode] | false | null | undefined;

export function PropertyRows({ rows }: { rows: readonly PropertyRow[] }) {
  return (
    <PropertyList>
      {rows.map(
        (row) =>
          row && (
            <Property key={row[0]} label={row[0]}>
              {row[1]}
            </Property>
          ),
      )}
    </PropertyList>
  );
}

export function EditDeleteActions({
  name,
  onEdit,
  onDelete,
  alwaysVisible,
  inline = false,
}: {
  name: string;
  onEdit: () => void;
  onDelete?: () => void;
  alwaysVisible?: boolean;
  inline?: boolean;
}) {
  const buttons = (
    <>
      <RowAction label={`Edit ${name}`} onClick={onEdit}>
        <Pencil aria-hidden="true" />
      </RowAction>
      {onDelete && (
        <RowAction label={`Delete ${name}`} destructive onClick={onDelete}>
          <Trash2 aria-hidden="true" />
        </RowAction>
      )}
    </>
  );
  if (inline)
    return (
      <div role="group" aria-label={`Actions for ${name}`} className="flex shrink-0 gap-0.5">
        {buttons}
      </div>
    );
  return (
    <RowActions label={`Actions for ${name}`} alwaysVisible={alwaysVisible}>
      {buttons}
    </RowActions>
  );
}

export function GroupedSettingsList<T>({
  items,
  groups,
  loading,
  error,
  label,
  noun,
  onRetry,
  empty,
  noMatch,
  renderRow,
}: {
  items: readonly T[];
  groups: readonly { key: string; title: string; items: readonly T[] }[];
  loading: boolean;
  error: Error | null;
  label: string;
  noun: string;
  onRetry: () => void;
  empty: ReactNode;
  noMatch?: ReactNode;
  renderRow: (item: T) => ReactNode;
}) {
  return (
    <ListBody
      phase={listPhase({ items: [...items], loading, error })}
      loading={
        <div role="status" aria-label={`Loading ${noun}`}>
          <SettingsList hidden>
            {[0, 1].map((i) => (
              <Item key={i} asChild size="xs">
                <li>
                  <ItemContent>
                    <p className="text-sm font-medium">
                      <SkeletonText width="12rem" />
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <SkeletonText width="16rem" />
                    </p>
                  </ItemContent>
                </li>
              </Item>
            ))}
          </SettingsList>
        </div>
      }
      error={<ErrorState variant="compact" title={`Couldn’t load ${noun}`} onRetry={onRetry} />}
      empty={empty}
    >
      {() =>
        groups.length ? (
          <div className="grid min-w-0 gap-6" role="list" aria-label={label}>
            {groups.map(({ key, title, items: rows }) => (
              <div role="listitem" key={key}>
                <SettingsList title={`${title} (${rows.length})`} label={title}>
                  {rows.map(renderRow)}
                </SettingsList>
              </div>
            ))}
          </div>
        ) : (
          (noMatch ?? empty)
        )
      }
    </ListBody>
  );
}

export function AutomationShell({
  agentId,
  region,
  before,
  deleteDialog,
  children,
}: {
  agentId: string;
  region: ComponentProps<"div">["ref"];
  before?: ReactNode;
  deleteDialog?: ComponentProps<typeof ConfirmDialog> | null;
  children: ReactNode;
}) {
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      {before}
      <SourceWarnings agentId={agentId}>{children}</SourceWarnings>
      {deleteDialog && <ConfirmDialog {...deleteDialog} />}
    </div>
  );
}

export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  description,
  multiline = false,
  ...props
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  description?: string;
  multiline?: boolean;
} & Omit<
  ComponentProps<typeof Input> & ComponentProps<typeof Textarea>,
  "id" | "value" | "onChange" | "aria-invalid" | "aria-describedby"
>) {
  return (
    <LabeledField
      id={id}
      label={label}
      description={description}
      invalid={Boolean(error)}
      errorMessage={error}
      renderControl={({ id: controlId, invalid, describedBy }) => {
        const shared = {
          ...props,
          id: controlId,
          value,
          "aria-invalid": invalid || undefined,
          "aria-describedby": describedBy,
        };
        return multiline ? (
          <Textarea {...shared} onChange={(event) => onChange(event.target.value)} />
        ) : (
          <Input {...shared} onChange={(event) => onChange(event.target.value)} />
        );
      }}
    />
  );
}
