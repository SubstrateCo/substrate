import type { AgentConfiguration } from "@substrate/contracts/agents";
import {
  marketplaceTemplates,
  marketplaceSkill,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";

import { Link, useSearch } from "@tanstack/react-router";

import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { MarketplaceInstallDialog } from "./install-dialog";
import { MarketplaceTile } from "./marketplace-tile";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { CatalogRow } from "@/components/agents/device/configuration-page";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { FilterBar, type FilterField, type FilterValue } from "@/components/filters";
import { PageToolbar, PageBody, PageSection } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { SettingsList, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { harnessBridge } from "@/lib/desktop/bridges";
import { ArrowLeft, Blocks, Search } from "lucide-react";

const categoryFields: FilterField<"category">[] = [
  {
    id: "category",
    label: "Category",
    kind: "option",
    icon: Blocks,
    operators: ["is"],
    options: ["Team", "Personal"].map((value) => ({ value, label: value })),
  },
];

export function AgentMarketplace({
  agents,
  onOpenAgent,
  onUseRoutineDraft,
}: {
  agents: AgentConfiguration[];
  onOpenAgent: (id: string) => void;
  /** Opens the agent's routines with this draft ready to review. */
  onUseRoutineDraft: (agentId: string, draft: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterValue<"category">>({});
  const category = filters.category?.values[0];
  const { templateId } = useSearch({ from: "/_authenticated/_frame/_workspace/agents" });
  const region = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<MarketplaceTemplate>(region);
  const selected = marketplaceTemplates.find((entry) => entry.id === templateId);
  const listPosition = useRef<number | undefined>(undefined);
  const returnTemplate = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const scroller = region.current?.closest<HTMLElement>('[data-slot="page-body"]');
    if (!scroller) return;
    if (selected) {
      returnTemplate.current = selected.id;
      scroller.scrollTop = 0;
      region.current?.focus({ preventScroll: true });
      return;
    }
    if (returnTemplate.current) {
      scroller.scrollTop = listPosition.current ?? 0;
      const tile = region.current?.querySelector<HTMLElement>(
        `[data-marketplace-template="${returnTemplate.current}"]`,
      );
      (tile ?? region.current)?.focus({ preventScroll: true });
    }
    const rememberPosition = () => {
      listPosition.current = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", rememberPosition);
    return () => scroller.removeEventListener("scroll", rememberPosition);
  }, [selected]);
  const shown = marketplaceTemplates.filter(
    (entry) =>
      (!category || entry.category === category) &&
      [entry.name, entry.summary, ...entry.skills]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  let content: ReactNode;
  if (selected)
    content = (
      <MarketplaceDetail
        key={selected.id}
        template={selected}
        agents={agents}
        onUseRoutineDraft={onUseRoutineDraft}
      />
    );
  else
    content = (
      <PageSection>
        <PageToolbar
          search={{
            label: "Search marketplace",
            placeholder: "Search agents or skills",
            value: query,
            onChange: setQuery,
          }}
          filters={
            <FilterBar
              aria-label="Agent category"
              fields={categoryFields}
              value={filters}
              onValueChange={setFilters}
            />
          }
          actions={
            <span className="text-xs text-muted-foreground">
              {shown.length} {shown.length === 1 ? "agent" : "agents"}
            </span>
          }
        />
        {shown.length ? (
          <div className="grid min-w-0 gap-4 @2xl/marketplace:grid-cols-2 @5xl/marketplace:grid-cols-3">
            {shown.map((entry) => (
              <MarketplaceTile
                key={entry.id}
                template={entry}
                onSelect={() => {
                  listPosition.current =
                    region.current?.closest('[data-slot="page-body"]')?.scrollTop;
                }}
              />
            ))}
          </div>
        ) : (
          <ContentNotice
            icon={Search}
            title="No agents match"
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setFilters({});
                }}
              >
                Clear filters
              </Button>
            }
          />
        )}
      </PageSection>
    );
  return (
    <PageBody width="full">
      <div
        ref={region}
        tabIndex={-1}
        className="@container/marketplace grid min-w-0 gap-6 outline-none"
      >
        {selected && (
          <div>
            <Button asChild variant="link" size="selection">
              <Link
                from="/agents"
                to="/agents"
                search={(previous) => ({ ...previous, templateId: undefined })}
                resetScroll={false}
              >
                <ArrowLeft aria-hidden /> Back to marketplace
              </Link>
            </Button>
          </div>
        )}
        <PageHeader
          leading={!selected ? <PageMobileBackButton label="Back to agents" /> : undefined}
          title={selected?.name ?? "Marketplace"}
          description={
            selected?.summary ??
            "Find an agent for your work. Use your existing model subscription."
          }
          icon={selected && <AgentAvatarView avatar={selected.avatar} size="xl" animated={false} />}
          actions={
            selected &&
            harnessBridge() && (
              <Button variant="outline" size="sm" onClick={() => dialog.open(selected)}>
                Add agent
              </Button>
            )
          }
        />
        {selected && !harnessBridge() && (
          <p className="text-sm text-muted-foreground">
            To add {selected.name}, open Agents → Marketplace in the Substrate desktop app.
          </p>
        )}
        {content}
        {dialog.value && (
          <MarketplaceInstallDialog
            template={dialog.value}
            onClose={dialog.close}
            onRestoreFocus={dialog.restoreFocus}
            onInstalled={onOpenAgent}
          />
        )}
      </div>
    </PageBody>
  );
}

function MarketplaceDetail({
  template,
  agents,
  onUseRoutineDraft,
}: {
  template: MarketplaceTemplate;
  agents: AgentConfiguration[];
  onUseRoutineDraft: (agentId: string, draft: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          {template.publisher} · {template.version} · {template.skills.length} skills ·{" "}
          {template.routines.length} routine drafts
        </span>
      </div>
      <Tabs defaultValue="overview" variant="line" listLayout="fill">
        <div className="border-b">
          <div className="grid h-8 w-fit max-md:h-11">
            <TabsList aria-label="Agent details">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="included">Included</TabsTrigger>
              <TabsTrigger value="capabilities">Capabilities</TabsTrigger>
            </TabsList>
          </div>
        </div>
        <TabsContent value="overview">
          <div className="grid gap-6 pt-6 @3xl/marketplace:grid-cols-2">
            <SettingsSection title="What this agent can do">
              <SettingsList label="Agent skills">
                {template.skills.map((reference) => {
                  const skill = marketplaceSkill(reference);
                  return (
                    <CatalogRow
                      key={reference}
                      name={skill.name.replaceAll("-", " ")}
                      detail={skill.source}
                    />
                  );
                })}
              </SettingsList>
            </SettingsSection>
            <div className="grid content-start gap-6">
              <SettingsSection
                title="Try it with your own material"
                description="Adding creates a paused agent. Enable it in its settings, then send it a message like this one."
              >
                <p className="rounded-lg bg-inset p-4 text-sm/relaxed">{template.firstPrompt}</p>
              </SettingsSection>
              <SettingsSection title="Scope and access" description={template.boundary}>
                <p className="text-sm text-muted-foreground">
                  Works with the material you choose. Routine drafts stay off until you review and
                  save them.
                </p>
              </SettingsSection>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="included">
          <div className="grid gap-6 pt-6">
            <SettingsSection
              title={`${template.skills.length} included ${template.skills.length === 1 ? "skill" : "skills"}`}
            >
              <SettingsList label="Included skills">
                {template.skills.map((reference) => {
                  const skill = marketplaceSkill(reference);
                  return <CatalogRow key={reference} name={skill.name} detail={skill.source} />;
                })}
              </SettingsList>
            </SettingsSection>
            <SettingsSection
              title={`${template.routines.length} routine ${template.routines.length === 1 ? "draft" : "drafts"} · Off`}
              description="Adding or enabling an agent never schedules these. Use a draft with one of your agents, then review its sources, private destination and timezone before you save it."
            >
              <SettingsList label="Included routine drafts">
                {template.routines.map((routine) => (
                  <CatalogRow
                    key={routine.id}
                    name={routine.name}
                    detail={routine.instructions}
                    actions={
                      agents.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Use draft ${routine.name}`}
                            >
                              Use draft
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {agents.map((agent) => (
                              <DropdownMenuItem
                                key={agent.id}
                                onSelect={() =>
                                  onUseRoutineDraft(agent.id, `${template.id}/${routine.id}`)
                                }
                              >
                                <AgentAvatarView avatar={agent.avatar} />
                                {agent.name}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )
                    }
                  />
                ))}
              </SettingsList>
            </SettingsSection>
            {template.requirements.map((requirement) => (
              <SettingsSection
                key={requirement.id}
                title={`${requirement.name} · ${requirement.optional ? "Optional" : "Required"}`}
                description="Choose a compatible Workspace, Personal or This desktop connection when you add this agent."
              >
                <p className="text-sm text-muted-foreground">
                  {requirement.capabilities
                    .map((capability) => capability.id.replaceAll("-", " "))
                    .join(" · ")}
                  {requirement.localOption && " · Keyless setup available"}
                </p>
              </SettingsSection>
            ))}
          </div>
        </TabsContent>
        <TabsContent value="capabilities">
          <div className="grid min-w-0 gap-6 pt-6">
            <SettingsSection title="Role instructions">
              <p className="text-sm whitespace-pre-wrap">{template.instructions}</p>
            </SettingsSection>
            <SettingsSection
              title="Skill sources"
              description="Skills are installed from these repositories. Review installed instructions in the agent's skill settings."
            >
              <SettingsList label="Skill sources">
                {template.skills.map((reference) => {
                  const skill = marketplaceSkill(reference);
                  return <CatalogRow key={reference} name={skill.name} detail={skill.source} />;
                })}
              </SettingsList>
            </SettingsSection>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
