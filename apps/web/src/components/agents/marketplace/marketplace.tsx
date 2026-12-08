import type { AgentConfiguration } from "@substrate/contracts/agents";
import {
  marketplaceTemplates,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";

import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { MarketplaceInstallDialog } from "./install-dialog";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { CatalogRow, ConfigurationList } from "@/components/agents/device/configuration-page";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageBody,
  PageSection,
  PageToolbar,
  PageToolbarActions,
} from "@/components/layout/page-layout";
import { SettingsSection } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, ArrowRight, Search } from "lucide-react";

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
  const [category, setCategory] = useState("All");
  const [selectedId, setSelectedId] = useState<string>();
  const region = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<MarketplaceTemplate>(region);
  const selected = marketplaceTemplates.find((entry) => entry.id === selectedId);
  const shown = marketplaceTemplates.filter(
    (entry) =>
      (category === "All" || entry.category === category) &&
      [
        entry.name,
        entry.summary,
        ...entry.skills.map((skill) => `${skill.name} ${skill.description}`),
      ]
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
        onAdd={() => dialog.open(selected)}
        onUseRoutineDraft={onUseRoutineDraft}
      />
    );
  else
    content = (
      <PageSection>
        <PageToolbar>
          <div className="w-full sm:w-80">
            <Input
              type="search"
              aria-label="Search marketplace"
              placeholder="Search agents or skills"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <PageToolbarActions>
            <SegmentedControl
              aria-label="Agent category"
              value={category}
              options={["All", "Team", "Personal"].map((value) => ({ value, label: value }))}
              onValueChange={setCategory}
            />
          </PageToolbarActions>
        </PageToolbar>
        {shown.length ? (
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((entry) => (
              <Card key={entry.id} size="sm">
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <AgentAvatarView avatar={entry.avatar} />
                    <CardTitle>{entry.name}</CardTitle>
                  </div>
                  <CardDescription>{entry.summary}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4">
                    <p className="text-xs text-muted-foreground">
                      {entry.skills.length} {entry.skills.length === 1 ? "skill" : "skills"} ·{" "}
                      {entry.routines.length} routine{" "}
                      {entry.routines.length === 1 ? "draft" : "drafts"}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      {entry.exa && <p className="text-xs text-muted-foreground">Keyless Exa</p>}
                      <Button
                        variant="outline"
                        size="sm"
                        className="ml-auto"
                        aria-label={`View ${entry.name}`}
                        onClick={() => setSelectedId(entry.id)}
                      >
                        View <ArrowRight />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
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
                  setCategory("All");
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
    <PageBody width={selected ? "reading" : "full"}>
      <div ref={region} tabIndex={-1} className="grid min-w-0 gap-6 outline-none">
        <PageHeader
          title={selected?.name ?? "Marketplace"}
          description={
            selected?.summary ??
            "Six first-party agents. Bring your existing model subscription; no extra accounts to connect."
          }
          leading={
            selected && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedId(undefined)}>
                <ArrowLeft /> Marketplace
              </Button>
            )
          }
        />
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
  onAdd,
  onUseRoutineDraft,
}: {
  template: MarketplaceTemplate;
  agents: AgentConfiguration[];
  onAdd: () => void;
  onUseRoutineDraft: (agentId: string, draft: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <AgentAvatarView avatar={template.avatar} />
        <Tag>Substrate · {template.version}</Tag>
      </div>
      <p className="text-sm text-muted-foreground">{template.boundary}</p>
      <div>
        <Button onClick={onAdd}>Add agent</Button>
      </div>
      <Tabs defaultValue="overview">
        <div className="border-b">
          <TabsList variant="line" aria-label="Agent details">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="included">Included</TabsTrigger>
            <TabsTrigger value="capabilities">Capabilities</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="overview">
          <div className="grid gap-6 pt-6">
            <SettingsSection
              title="Try it with your own material"
              description="Adding creates a paused agent. Enable it in its settings, then send it a message like this one."
            >
              <p className="text-sm">{template.firstPrompt}</p>
            </SettingsSection>
          </div>
        </TabsContent>
        <TabsContent value="included">
          <div className="grid gap-6 pt-6">
            <SettingsSection
              title={`${template.skills.length} included ${template.skills.length === 1 ? "skill" : "skills"}`}
            >
              <ConfigurationList label="Included skills">
                {template.skills.map((skill) => (
                  <CatalogRow key={skill.id} name={skill.name} detail={skill.description} />
                ))}
              </ConfigurationList>
            </SettingsSection>
            <SettingsSection
              title={`${template.routines.length} routine ${template.routines.length === 1 ? "draft" : "drafts"} · Off`}
              description="Adding or enabling an agent never schedules these. Use a draft with one of your agents, then review its sources, private destination and timezone before you save it."
            >
              <ConfigurationList label="Included routine drafts">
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
              </ConfigurationList>
            </SettingsSection>
            {template.exa && (
              <SettingsSection title="Exa · Optional live research">
                <p className="text-sm">
                  {template.boundary} Search and fetch only; no paid Agent tools. Live connection
                  health is checked in the agent’s MCP settings.
                </p>
              </SettingsSection>
            )}
          </div>
        </TabsContent>
        <TabsContent value="capabilities">
          <div className="grid min-w-0 gap-6 pt-6">
            <SettingsSection title="Role instructions">
              <p className="text-sm whitespace-pre-wrap">{template.instructions}</p>
            </SettingsSection>
            {template.skills.map((skill) => (
              <SettingsSection key={skill.id} title={skill.name}>
                <p className="text-sm whitespace-pre-wrap">{skill.content}</p>
              </SettingsSection>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
