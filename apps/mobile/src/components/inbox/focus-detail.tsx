import {
  attentionAgent,
  type AttentionEntry,
} from "@substrate/contracts/agent-work/presentation/attention/inbox";

import { useQueryClient } from "@tanstack/react-query";

import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { attentionReasons, invitationLabels, invitationSubject } from "./focus-labels";
import { AttentionEntryBody } from "@/components/agent-work/attention/attention-entry-body";
import { AgentWorkEnvProvider } from "@/components/agent-work/env";
import { KeyboardAvoidingView, keyboardDismissProps } from "@/components/messaging/shared/keyboard";
import { useEnterMotion } from "@/components/motion";
import { AnimatedView } from "@/components/motion/animated-view";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { ScreenHeader, WorkspaceScreen } from "@/components/workspace/screen";
import { useAgentWorkEnv } from "@/features/agent-work/use-agent-work-env";
import { useFocus, type FocusItem } from "@/features/inbox/focus";
import { errorText, formatDate, formatDateTime } from "@/features/records/format";
import { useTasksWrite } from "@/features/records/queries";
import { EmptyState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { appHref, asHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { captureToast } from "@/lib/toast";
import { queryKeys, type QueryScope } from "@/queries/keys";
import { router } from "expo-router";
import { ArrowUpRight, Check, CheckCheck } from "lucide-react-native";

function DetailFrame({
  label,
  title,
  context,
  children,
}: {
  label: string;
  title: string;
  context?: string;
  children: ReactNode;
}) {
  const navigation = useWorkspaceNavigation();
  const rise = useEnterMotion("rise");
  return (
    <WorkspaceScreen testID="inbox-detail">
      <ScreenHeader
        title={label}
        onBack={() => navigation.back("/inbox")}
        backLabel="Back to inbox"
      />
      <KeyboardAvoidingView className="flex-1">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-6 px-4 py-6"
          {...keyboardDismissProps}
        >
          <AnimatedView entering={rise}>
            <View className="gap-6">
              <View className="gap-2">
                <Text className="text-xl font-semibold" accessibilityRole="header">
                  {title}
                </Text>
                {context ? <Text className="text-xs text-muted-foreground">{context}</Text> : null}
              </View>
              {children}
            </View>
          </AnimatedView>
        </ScrollView>
      </KeyboardAvoidingView>
    </WorkspaceScreen>
  );
}

function LinkButton({
  label,
  variant = "outline",
  onPress,
}: {
  label: string;
  variant?: "outline" | "ghost";
  onPress: () => void;
}) {
  return (
    <Button variant={variant} size="sm" onPress={onPress}>
      <Text>{label}</Text>
      <Icon as={ArrowUpRight} className="size-4 text-foreground" />
    </Button>
  );
}

const open = (path: string) => router.push(asHref(path));

/** A question, approval or recovery: the owner answers or approves it here, as on the web. */
function DecisionDetail({ entry }: { entry: AttentionEntry }) {
  const navigation = useWorkspaceNavigation();
  const env = useAgentWorkEnv();
  const agent = attentionAgent(entry);
  const place = entry.kind === "request" ? entry.request.place : undefined;
  const question = entry.group === "Questions";
  return (
    <DetailFrame
      label={attentionReasons[entry.group]}
      title={question ? `${agent.name} needs your answer` : entry.subject}
      context={question ? undefined : agent.name}
    >
      <AgentWorkEnvProvider value={env}>
        <AttentionEntryBody key={entry.id} entry={entry} />
      </AgentWorkEnvProvider>
      <View className="flex-row flex-wrap gap-2">
        {place?.access === "visible" ? (
          <LinkButton
            label="Open conversation"
            onPress={() =>
              navigation.openConversation(place.conversationId, place.anchorMessageId ?? undefined)
            }
          />
        ) : null}
        <LinkButton
          label="Agent work"
          variant="ghost"
          onPress={() => open(appHref("agents", { agentId: agent.id }))}
        />
      </View>
    </DetailFrame>
  );
}

function WorkDetail({
  scope,
  item,
}: {
  scope: QueryScope;
  item: Extract<FocusItem, { kind: "work" }>;
}) {
  const client = useQueryClient();
  const navigation = useWorkspaceNavigation();
  const complete = useTasksWrite(scope);
  const work = item.work;
  const task = work.entityType === "task";
  const target = task
    ? { kind: "task" as const, id: work.entityId, projectId: work.location }
    : { kind: "deal" as const, id: work.entityId };
  return (
    <DetailFrame
      label={task ? "Assigned to you" : "You own this deal"}
      title={work.title}
      context={work.context ?? undefined}
    >
      <Text className="text-sm text-muted-foreground">
        {task ? "Due" : "Expected to close"} {formatDate(work.dueDate)}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {task ? (
          <Button
            size="sm"
            disabled={complete.isPending}
            onPress={() => {
              const feedback = captureToast();
              complete.mutate(
                {
                  action: "updateTask",
                  projectEntityId: work.location,
                  taskEntityId: work.entityId,
                  status: "completed",
                },
                {
                  onSuccess: () => {
                    haptic("success");
                    navigation.back("/inbox");
                    void client.invalidateQueries({ queryKey: queryKeys.attention(scope.userId) });
                  },
                  onError: (error) =>
                    feedback.error(
                      errorText(
                        error instanceof Error ? error : null,
                        "Couldn’t complete the task.",
                      ),
                    ),
                },
              );
            }}
          >
            <Icon as={Check} className="size-4 text-primary-foreground" />
            <Text>{complete.isPending ? "Completing." : "Complete"}</Text>
          </Button>
        ) : null}
        <LinkButton
          label={task ? "Open task" : "Open deal"}
          onPress={() => navigation.openRecord(target)}
        />
      </View>
    </DetailFrame>
  );
}

function Detail({ scope, item }: { scope: QueryScope; item: FocusItem }) {
  if (item.kind === "work") return <WorkDetail scope={scope} item={item} />;
  if (item.kind === "routine") {
    const routine = item.routine;
    return (
      <DetailFrame
        label="Routine approval needed"
        title={routine.name}
        context={routine.agent.name}
      >
        <Text className="text-sm text-muted-foreground">
          {routine.agent.name} changed this routine. It runs again after you approve it.
        </Text>
        <View className="flex-row">
          <LinkButton
            label="Review routine"
            onPress={() =>
              open(appHref("agents", { agentId: routine.agent.id, section: "routines" }))
            }
          />
        </View>
      </DetailFrame>
    );
  }
  if (item.kind === "invitation") {
    const invitation = item.invitation;
    const label = invitationLabels[invitation.kind];
    return (
      <DetailFrame label={label.context} title={invitationSubject(invitation)}>
        <Text className="text-sm text-muted-foreground">
          Expires {formatDateTime(invitation.expiresAt)}
        </Text>
        <View className="flex-row">
          <LinkButton
            label="Review invitation"
            onPress={() =>
              open(
                invitation.kind === "sharing"
                  ? `/accept-sharing/${invitation.id}`
                  : `/accept-invitation/${invitation.id}`,
              )
            }
          />
        </View>
      </DetailFrame>
    );
  }
  return <DecisionDetail entry={item.entry} />;
}

/** One Focus item, pushed over the Inbox. It closes itself when the item no longer needs you. */
export function FocusDetailScreen({ id }: { id: string }) {
  const { userId, organizationId } = useWorkspace();
  const scope = { userId, organizationId };
  const navigation = useWorkspaceNavigation();
  const focus = useFocus(scope);
  const item = focus.find(id);
  if (item) return <Detail scope={scope} item={item} />;
  return (
    <WorkspaceScreen testID="inbox-detail">
      <ScreenHeader
        title="Inbox"
        onBack={() => navigation.back("/inbox")}
        backLabel="Back to inbox"
      />
      {focus.loading ? (
        <LoadingRows rows={3} label="Loading" />
      ) : (
        <EmptyState icon={CheckCheck} title="This no longer needs your action" />
      )}
    </WorkspaceScreen>
  );
}
