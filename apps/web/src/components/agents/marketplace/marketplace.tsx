import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { MarketplaceTemplate } from "@substrate/contracts/agents/marketplace";

import { useQuery } from "@tanstack/react-query";

import { useContext, useRef, useState } from "react";
import type { ReactNode } from "react";

import { MarketplaceInstallDialog } from "./install-dialog";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { CatalogRow, ConfigurationList } from "@/components/agents/device/configuration-page";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageBody,
  PageSection,
  PageToolbar,
  PageToolbarActions,
} from "@/components/layout/page-layout";
import { SettingsSection } from "@/components/layout/settings-section";
import {
  ComposerDrafts,
  composerDraftKey,
} from "@/components/messaging/composer/composer-draft-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { savedAgentInput } from "@/lib/agents/saved-agent";
import { marketplaceOptions, useMarketplaceActions } from "@/queries/agents/marketplace";
import { useAgentMutations } from "@/queries/agents/mutations";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { ArrowLeft, ArrowRight, Search, Store } from "lucide-react";
import { toast } from "sonner";

export function AgentMarketplace({
  agents,
  onOpenAgent,
}: {
  agents: AgentConfiguration[];
  onOpenAgent: (id: string, settings?: "overview" | "routines" | "skills" | "mcps") => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const catalog = useQuery(marketplaceOptions(userId, organizationId));
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [selectedId, setSelectedId] = useState<string>();
  const [installedId, setInstalledId] = useState<string>();
  const region = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<{ template: MarketplaceTemplate; anotherCopy: boolean }>(region);
  const selected = catalog.data?.find((entry) => entry.id === selectedId);
  const existing =
    agents.find(
      (agent) => agent.id === installedId && agent.marketplace?.templateId === selectedId,
    ) ?? agents.find((agent) => agent.marketplace?.templateId === selectedId);
  const shown = catalog.data?.filter(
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
  if (catalog.isPending) content = <LoadingState label="Loading marketplace" />;
  else if (catalog.error)
    content = (
      <ErrorState title="Couldn’t load marketplace" onRetry={() => void catalog.refetch()} />
    );
  else if (selected)
    content = (
      <MarketplaceDetail
        key={`${selected.id}/${existing?.id}`}
        template={selected}
        agent={existing}
        onAdd={(anotherCopy) => dialog.open({ template: selected, anotherCopy })}
        onOpenAgent={onOpenAgent}
      />
    );
  else {
    let results: ReactNode;
    if (!catalog.data.length)
      results = <ContentNotice icon={Store} title="Marketplace unavailable" />;
    else if (!shown?.length)
      results = (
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
      );
    else
      results = (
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
                    {entry.skills.length} skills · {entry.routines.length} routine drafts
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {entry.exa ? "Keyless Exa" : "No extra account"}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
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
      );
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
        {results}
      </PageSection>
    );
  }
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
            {...dialog.value}
            onClose={dialog.close}
            onRestoreFocus={dialog.restoreFocus}
            onInstalled={(agent) => {
              setInstalledId(agent.id);
              dialog.close();
            }}
          />
        )}
      </div>
    </PageBody>
  );
}

function MarketplaceDetail({
  template,
  agent,
  onAdd,
  onOpenAgent,
}: {
  template: MarketplaceTemplate;
  agent: AgentConfiguration | undefined;
  onAdd: (anotherCopy: boolean) => void;
  onOpenAgent: (id: string, settings?: "overview" | "routines" | "skills" | "mcps") => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const { prepare } = useMarketplaceActions(userId);
  const { save } = useAgentMutations(userId);
  const direct = useDirectMessage(organizationId);
  const drafts = useContext(ComposerDrafts);
  const reportFailure = (error: Error) =>
    toast.error(actionErrorMessage(error, "Couldn’t complete that action. Try again."));
  let state = "Setup needed";
  if (agent?.enabled) state = "Enabled";
  else if (agent?.marketplace?.prepared) state = "Paused";
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <AgentAvatarView avatar={agent?.avatar ?? template.avatar} />
        <Tag>Substrate · {template.version}</Tag>
        {agent && <Tag>{state}</Tag>}
      </div>
      <p className="text-sm text-muted-foreground">{template.boundary}</p>
      <div className="flex flex-wrap items-center gap-2">
        {!agent ? (
          <Button onClick={() => onAdd(false)}>Add agent</Button>
        ) : (
          <>
            {!agent.marketplace?.prepared ? (
              <PendingButton
                pending={prepare.isPending}
                onClick={() => prepare.mutate(agent.id, { onError: reportFailure })}
              >
                Finish setup on home desktop
              </PendingButton>
            ) : (
              <PendingButton
                pending={save.isPending}
                onClick={() =>
                  save.mutate(savedAgentInput(agent, { enabled: !agent.enabled }), {
                    onError: reportFailure,
                  })
                }
              >
                {agent.enabled ? "Pause agent" : "Enable agent"}
              </PendingButton>
            )}
            <Button variant="outline" onClick={() => onOpenAgent(agent.id, "overview")}>
              Agent settings
            </Button>
            <Button variant="ghost" onClick={() => onAdd(true)}>
              Add another copy
            </Button>
          </>
        )}
      </div>
      {agent?.marketplace?.prepared && (
        <p className="text-sm text-muted-foreground">
          Core files are installed. Enabled is a setting, not proof it is running. Work waits while
          its home desktop or model is unavailable. Pausing ends its live turns.
        </p>
      )}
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
            <SettingsSection title="Try it with your own material">
              <p className="text-sm">{template.firstPrompt}</p>
              {agent?.enabled && (
                <PendingButton
                  pending={direct.isPending}
                  onClick={() =>
                    direct.mutate(
                      { agentIds: [agent.id] },
                      {
                        onError: reportFailure,
                        onSuccess: ({ id }) => {
                          const key = composerDraftKey(organizationId, id);
                          if (drafts && !drafts.get(key)) drafts.set(key, template.firstPrompt);
                          onOpenAgent(agent.id);
                        },
                      },
                    )
                  }
                >
                  Start conversation
                </PendingButton>
              )}
              <p className="text-sm text-muted-foreground">
                Opens one private DM with an unsent prompt. Existing drafts are kept.
              </p>
            </SettingsSection>
          </div>
        </TabsContent>
        <TabsContent value="included">
          <div className="grid gap-6 pt-6">
            <SettingsSection title={`${template.skills.length} included skills`}>
              <ConfigurationList label="Included skills">
                {template.skills.map((skill) => (
                  <CatalogRow key={skill.id} name={skill.name} detail={skill.description} />
                ))}
              </ConfigurationList>
              {agent && (
                <Button variant="outline" onClick={() => onOpenAgent(agent.id, "skills")}>
                  Manage skills
                </Button>
              )}
            </SettingsSection>
            <SettingsSection
              title={`${template.routines.length} routine drafts · Off`}
              description="Adding or enabling an agent never schedules these. Review sources, private destination and timezone separately."
            >
              <ConfigurationList label="Included routine drafts">
                {template.routines.map((routine) => (
                  <CatalogRow key={routine.id} name={routine.name} detail={routine.instructions} />
                ))}
              </ConfigurationList>
              {agent && (
                <Button variant="outline" onClick={() => onOpenAgent(agent.id, "routines")}>
                  Review routine drafts
                </Button>
              )}
            </SettingsSection>
            {template.exa && (
              <SettingsSection title="Exa · Optional live research">
                <p className="text-sm">
                  {template.boundary} Search and fetch only; no paid Agent tools. Live connection
                  health is checked in MCP settings.
                </p>
                {agent && (
                  <Button variant="outline" onClick={() => onOpenAgent(agent.id, "mcps")}>
                    MCP connections
                  </Button>
                )}
                {agent?.marketplace?.prepared && (
                  <PendingButton
                    variant="outline"
                    pending={prepare.isPending}
                    onClick={() => prepare.mutate(agent.id, { onError: reportFailure })}
                  >
                    Retry bundled Exa setup
                  </PendingButton>
                )}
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
