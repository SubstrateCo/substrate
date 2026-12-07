import {
  wakeReason,
  type AgentRequestView,
  type AgentStatusView,
  type AgentWorkItemView,
  type AgentWorkSessionView,
} from "@substrate/contracts/agent-work";
import { hiddenConversation } from "@substrate/contracts/agent-work/presentation/hidden-records";
import { outputLabel, outputLink } from "@substrate/contracts/agent-work/presentation/links";
import { isOpenRequest } from "@substrate/contracts/agent-work/presentation/requests/requests";
import { turnLabel, turnTone } from "@substrate/contracts/agent-work/presentation/status";
import {
  queueReasons,
  queueStatus,
  workSubject,
  type WorkEntry,
} from "@substrate/contracts/agent-work/presentation/work-console";
import { formatDateTime, formatRelativeTime } from "@substrate/contracts/format/date";

import type { ReactNode } from "react";
import { View } from "react-native";

import { NeedsAttention } from "../attention/needs-attention";
import { useAgentWorkEnv } from "../env";
import { RequestCard } from "../requests/request-card";
import { InboxReceipt } from "../turns/inbox-receipt";
import { WorkStatusTag } from "../work-ui";
import { RemoveQueuedWork, StopWorkButton } from "./work-actions";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { workLinks, type WorkLink } from "@/features/agent-work/links";
import { useCancelWake } from "@/features/agent-work/mutations";
import { errorText } from "@/features/records/format";
import { captureToast } from "@/lib/toast";
import { ArrowRight, ArrowUpRight, FileText } from "lucide-react-native";

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <Text className="text-xs font-medium text-muted-foreground" accessibilityRole="header">
          {title}
        </Text>
        {count ? <Text className="text-xs text-muted-foreground">{count}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function LinkText({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      role="link"
      pressScale={false}
      onPress={onPress}
      className="min-h-8 flex-row items-center gap-2 self-start"
    >
      <Text className="text-sm text-primary">{label}</Text>
      <Icon as={ArrowUpRight} className="size-3.5 text-primary" />
    </Pressable>
  );
}

/** A wake the agent set for itself, which the owner can cancel before it runs. */
function ScheduledWake({ item }: { item: AgentWorkItemView }) {
  const { scope } = useAgentWorkEnv();
  const cancel = useCancelWake(scope);
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      <Text className="text-sm text-muted-foreground">
        Wakes at {formatDateTime(item.availableAt)}
      </Text>
      <Button
        variant="outline"
        size="sm"
        className="min-h-9"
        disabled={cancel.isPending}
        onPress={() => {
          const feedback = captureToast();
          cancel.mutate(item.id, {
            onError: (error) =>
              feedback.error(errorText(error, "We couldn't cancel the wake. Try again.")),
          });
        }}
      >
        <Text>{cancel.isPending ? "Cancelling…" : "Cancel wake"}</Text>
      </Button>
    </View>
  );
}

function WorkSources({
  session,
  sources,
  previews,
  onOpen,
}: {
  session?: AgentWorkSessionView;
  sources: { messageId: string; conversationId: string }[];
  previews: Record<string, string>;
  onOpen: (link: WorkLink) => void;
}) {
  if (session?.placeVisible === false)
    return <Text className="text-sm text-muted-foreground">{hiddenConversation}</Text>;
  if (sources.length)
    return sources.map((source, index) => {
      const label = sources.length > 1 ? `Source message ${index + 1}` : "Open source message";
      return (
        <Pressable
          key={source.messageId}
          role="link"
          accessibilityLabel={label}
          pressScale={false}
          onPress={() => onOpen(workLinks.message(source.conversationId, source.messageId))}
          className="gap-1 self-start"
        >
          <View className="flex-row items-center gap-2">
            <Text className="text-sm text-primary">{label}</Text>
            <Icon as={ArrowUpRight} className="size-3.5 text-primary" />
          </View>
          {previews[source.messageId] ? (
            <Text className="text-sm">{workSubject(previews[source.messageId])}</Text>
          ) : null}
        </Pressable>
      );
    });
  const place = session?.origin ?? session?.destination;
  if (place)
    return (
      <LinkText
        label="Open conversation"
        onPress={() =>
          onOpen({
            kind: "conversation",
            conversationId: place.conversationId,
            messageId: place.threadId ?? undefined,
          })
        }
      />
    );
  return (
    <Text className="text-sm text-muted-foreground">
      {session?.kind === "routine" ? "Scheduled routine" : "No accessible source message"}
    </Text>
  );
}

/** The header tools of work details: remove queued work, open the transcript, stop a run. */
export function WorkDetailActions({
  entry,
  onTranscript,
  onRemoved,
}: {
  entry: WorkEntry;
  onTranscript: (turnId: string) => void;
  onRemoved: () => void;
}) {
  return (
    <View className="flex-row flex-wrap items-center gap-1">
      {entry.kind === "queue" ? (
        <RemoveQueuedWork items={entry.queue.items} onRemoved={onRemoved} />
      ) : null}
      {entry.kind === "turn" ? (
        <Button
          variant="ghost"
          size="icon"
          className="size-9"
          accessibilityLabel="Transcript"
          onPress={() => onTranscript(entry.turn.id)}
        >
          <Icon as={FileText} className="size-4 text-foreground" />
        </Button>
      ) : null}
      {entry.kind === "turn" ? <StopWorkButton turn={entry.turn} /> : null}
    </View>
  );
}

/** Everything about one piece of work: status, what it needs, results, why it waits or started. */
export function WorkDetail({
  entry,
  session,
  name,
  status,
  requests,
  sourcePreviews,
  now,
  onSelectTurn,
  onOpenLink,
  onSettings,
}: {
  entry: WorkEntry;
  session?: AgentWorkSessionView;
  name: string;
  status?: AgentStatusView;
  requests: readonly AgentRequestView[];
  sourcePreviews: Record<string, string>;
  now: number;
  onSelectTurn: (turnId: string) => void;
  onOpenLink: (link: WorkLink) => void;
  onSettings: () => void;
}) {
  const turn = entry.kind === "turn" ? entry.turn : undefined;
  const queue = entry.kind === "queue" ? entry.queue : undefined;
  const open = requests.filter((request) => request.turnId === turn?.id && isOpenRequest(request));
  const workStatus = turn
    ? { tone: turnTone(turn, open[0]), label: turnLabel(turn, now, open[0]) }
    : queueStatus(queue!);
  const sources =
    turn?.sourceMessages ??
    queue?.items.flatMap((item) => {
      const ref = item.sourceRef;
      return ref?.source === "owner_message" ? [{ ...ref, createdAt: item.createdAt }] : [];
    }) ??
    [];
  const anchors =
    turn?.requestAnchors.flatMap((anchor) =>
      anchor.anchorMessageId && session?.origin
        ? [{ messageId: anchor.anchorMessageId, conversationId: session.origin.conversationId }]
        : [],
    ) ?? [];
  const links = [
    ...new Map([...sources, ...anchors].map((source) => [source.messageId, source])).values(),
  ];
  const outputs = turn?.outputs.filter((output) => output.kind !== "request") ?? [];
  const blocked = queue?.blockingTurnId;
  const reasons = turn?.wakeReasons ?? [
    ...new Set(
      queue?.items.flatMap((item) =>
        item.sourceRef && item.source !== "thread_context" ? [wakeReason(item.sourceRef)] : [],
      ) ?? [],
    ),
  ];
  const settings = queue && ["no_desktop", "agent_off"].includes(queue.waitReason);
  let resultNote = "No published results yet";
  if (turn?.finishedAt) resultNote = "No published results";
  if (turn?.outcome === "silent") resultNote = "Checked · nothing to report";
  return (
    <View className="gap-6">
      <View className="gap-2">
        <Text className="text-lg font-semibold" accessibilityRole="header">
          {entry.subject}
        </Text>
        <View className="flex-row flex-wrap items-center gap-2">
          <WorkStatusTag status={workStatus} />
          <Text className="text-xs text-muted-foreground">
            {turn ? "Started " : "Queued "}
            {formatRelativeTime(
              turn?.startedAt ?? turn?.createdAt ?? queue!.items[0]!.createdAt,
              now,
            )}
          </Text>
          {queue && queue.items.length > 1 ? (
            <Text className="text-xs text-muted-foreground">
              {queue.items.length} inputs in this batch
            </Text>
          ) : null}
        </View>
      </View>
      {turn?.status === "needs_attention" ? (
        <Section title="Needs you">
          <NeedsAttention turn={turn} agentName={name} />
        </Section>
      ) : null}
      {open.length > 0 ? (
        <Section title="Needs your response">
          {open.map((request) => (
            <RequestCard key={request.id} request={request} inline />
          ))}
        </Section>
      ) : null}
      {turn?.activity ? (
        <Section title="Latest activity">
          <Text className="text-sm">{turn.activity}</Text>
        </Section>
      ) : null}
      {turn && (turn.finishedAt || outputs.length > 0) ? (
        <Section title="Results" count={outputs.length || undefined}>
          {outputs.length ? (
            outputs.map((output) => {
              const link = outputLink(workLinks, output);
              const label = output.kind === "message" ? "Published reply" : outputLabel(output);
              return link ? (
                <LinkText key={output.id} label={label} onPress={() => onOpenLink(link)} />
              ) : (
                <Text key={output.id} className="text-sm">
                  {label}
                </Text>
              );
            })
          ) : (
            <Text className="text-sm text-muted-foreground">{resultNote}</Text>
          )}
        </Section>
      ) : null}
      {queue ? (
        <Section
          title={queue.waitReason === "uncertain" ? "Needs your decision" : "Why it's waiting"}
        >
          <Text className="text-sm">{queueReasons[queue.waitReason]}</Text>
          {queue.waitReason === "desktop_offline" ? (
            <Text className="text-sm text-muted-foreground">
              Open Substrate on {status?.device?.name ?? "the home desktop"} and select this
              workspace to pick up the work.
            </Text>
          ) : null}
          {queue.waitReason === "pickup" ? (
            <Text className="text-sm text-muted-foreground">
              A recent desktop heartbeat does not confirm that its work loop is responding. No
              pickup has been confirmed yet.
            </Text>
          ) : null}
          {queue.waitReason === "session_closed" ? (
            <Text className="text-sm text-muted-foreground">
              Open the source conversation and send a new message.
            </Text>
          ) : null}
          {settings ? (
            <Button variant="outline" size="sm" className="self-start" onPress={onSettings}>
              <Text>
                {queue.waitReason === "no_desktop" ? "Choose a desktop" : "Open agent settings"}
              </Text>
              <Icon as={ArrowRight} className="size-4 text-foreground" />
            </Button>
          ) : null}
          {blocked ? (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onPress={() => onSelectTurn(blocked)}
            >
              <Text>Open earlier work</Text>
              <Icon as={ArrowRight} className="size-4 text-foreground" />
            </Button>
          ) : null}
          {queue.items
            .filter((item) => item.source === "self_wake" && item.status === "pending")
            .map((item) => (
              <ScheduledWake key={item.id} item={item} />
            ))}
          {queue.items
            .filter((item) => item.held || item.status === "uncertain")
            .map((item) => (
              <InboxReceipt
                key={item.id}
                item={item}
                agentId={session?.userAgentId ?? ""}
                context={{ agentName: name, ahead: 0, busy: false, device: status?.device }}
              />
            ))}
        </Section>
      ) : null}
      {reasons.length > 0 ? (
        <Section title="Why this work started">
          <Text className="text-sm">{reasons.join(" · ")}</Text>
        </Section>
      ) : null}
      <Section title="From" count={links.length > 1 ? links.length : undefined}>
        <WorkSources
          session={session}
          sources={links}
          previews={sourcePreviews}
          onOpen={onOpenLink}
        />
      </Section>
    </View>
  );
}
