import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import type { ReactNode } from "react";

import { AssistantStatusTag } from "./assistant-status";
import {
  AgentConversationLinks,
  AgentMessages,
} from "@/components/agent-work/app/agent-page/agent-messages";
import type { AgentWorkspaceRoute } from "@/components/agent-work/app/agent-workspace-page";
import { Subscriptions } from "@/components/agent-work/subscriptions/subscriptions";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { OptionSelect } from "@/components/forms/option-select";
import { PageBody, PageTabBar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { assistantActor, assistantSource } from "@/lib/external-assistants/status";

const viewOptions = [
  { value: "messages", label: "Messages" },
  { value: "subscriptions", label: "Subscriptions" },
  { value: "settings", label: "Settings" },
] as const;

export type AssistantView = (typeof viewOptions)[number]["value"];

export function AssistantWorkspacePage({
  assistant,
  route,
  onViewChange,
  onMessage,
  onSettings,
  children,
}: {
  assistant: ExternalAssistantConfiguration;
  route: AgentWorkspaceRoute;
  onViewChange: (view: AssistantView) => void;
  onMessage: (target: { messageId?: string; turnId?: string }) => void;
  onSettings: () => void;
  children: ReactNode;
}) {
  const desktop = useMinWidth("md");
  let selectedView: AssistantView = "messages";
  if (route.settings) selectedView = "settings";
  else if (route.view === "subscriptions") selectedView = "subscriptions";

  let body: ReactNode;
  if (selectedView === "settings") body = children;
  else if (selectedView === "subscriptions")
    body = (
      <PageBody width="reading">
        <Subscriptions
          agentId={assistant.id}
          name={assistant.name}
          selectedId={route.subscriptionId}
          kind="external"
        />
      </PageBody>
    );
  else
    body = (
      <AgentMessages
        agentId={assistant.id}
        name={assistant.name}
        enabled={assistant.enabled}
        messageId={route.messageId}
        turnId={route.turnId}
        onNavigate={onMessage}
        onSettings={onSettings}
      />
    );
  return (
    <section
      aria-label="External assistant"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
    >
      <div className="shrink-0">
        <PageHeader
          variant="pane"
          bordered={desktop}
          leading={<PageMobileBackButton label="Back to agents" />}
          icon={<ActorAvatar actor={assistantActor(assistant)} size="md" />}
          title={
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-md:flex-col max-md:flex-nowrap max-md:items-start max-md:gap-y-0">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate">{assistant.name}</span>
                <ProviderMark provider={assistant.provider} size="md" />
              </span>
              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="truncate">{assistantSource(assistant)}</span>
                <AssistantStatusTag assistant={assistant} />
              </span>
            </span>
          }
          actions={
            selectedView === "messages" && (
              <AgentConversationLinks
                agentId={assistant.id}
                onMessage={(messageId) => onMessage({ messageId })}
              />
            )
          }
        />
        {desktop ? (
          <Tabs
            value={selectedView}
            onValueChange={(next) => {
              const option = viewOptions.find((item) => item.value === next);
              if (option) onViewChange(option.value);
            }}
            variant="line"
            listLayout="fill"
          >
            <PageTabBar>
              <TabsList aria-label="Agent view">
                {viewOptions.map((option) => (
                  <TabsTrigger key={option.value} value={option.value}>
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </PageTabBar>
          </Tabs>
        ) : (
          <div className="shrink-0 border-b px-4 py-1">
            <OptionSelect
              value={selectedView}
              options={viewOptions}
              onChange={onViewChange}
              trigger={{
                "aria-label": "Agent view",
                variant: "ghost",
                width: "fill",
                touchTarget: "medium",
              }}
              content={{ width: "trigger", touchTarget: "medium" }}
            />
          </div>
        )}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{body}</div>
    </section>
  );
}
