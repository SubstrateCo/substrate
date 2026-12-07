import type { AgentRequestView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import { attentionAgent } from "@substrate/contracts/agent-work/presentation/attention/inbox";
import type { WorkMood, WorkTone } from "@substrate/contracts/agent-work/presentation/status";

import { useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AttentionEntryBody } from "../attention/attention-entry-body";
import { AgentWorkEnvProvider, useAgentWorkEnv } from "../env";
import { CompactNotice } from "../message-card";
import { useTurnLabel } from "../turns/turn-status";
import { toneText, WorkIndicator } from "../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { useEnterMotion, useListMotion } from "@/components/motion";
import { AnimatedView } from "@/components/motion/animated-view";
import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useNeedsYou } from "@/features/agent-work/use-needs-you";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
} from "lucide-react-native";

export type ComposerNoticeLine = {
  key: string;
  agentId?: string;
  agentName: string;
  avatar: string | null;
  tone: WorkTone;
  mood?: WorkMood | null;
  label: ReactNode;
  status?: ReactNode;
  attentionIds?: string[];
  link?: { label: string; onPress: () => void };
  /** Scrolls the timeline to the work. */
  show?: () => void;
};

/** A live turn's label in the notice; it ticks while the turn runs. */
export function TurnNoticeLabel({
  turn,
  openRequest,
}: {
  turn: AgentWorkTurnView;
  openRequest?: AgentRequestView;
}) {
  return <>{useTurnLabel(turn, openRequest)}</>;
}

function LineAvatar({ line }: { line: ComposerNoticeLine }) {
  return (
    <View className="relative size-5">
      <AgentAvatarView avatar={line.avatar} size="xs" mood={line.mood ?? undefined} />
      <WorkIndicator tone={line.tone} compact />
    </View>
  );
}

function NoticePill({
  line,
  onReview,
}: {
  line: ComposerNoticeLine;
  onReview?: (line: ComposerNoticeLine) => void;
}) {
  return (
    <View className="min-h-11 flex-row items-center gap-2 border-b border-border py-2">
      <LineAvatar line={line} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-xs font-medium" numberOfLines={1}>
          {line.agentName}
        </Text>
        {line.status ?? (
          <Text
            className={cn("text-xs text-muted-foreground", toneText[line.tone])}
            numberOfLines={1}
          >
            {line.label}
          </Text>
        )}
      </View>
      {line.attentionIds && onReview ? (
        <Button
          size="sm"
          variant="ghost"
          accessibilityLabel={`Review ${line.agentName}'s decisions`}
          onPress={() => onReview(line)}
        >
          <Text className="text-xs">Review</Text>
        </Button>
      ) : null}
      {line.link ? (
        <Pressable
          role="link"
          pressScale={false}
          onPress={line.link.onPress}
          className="min-h-11 justify-center px-2"
        >
          <Text className="text-xs font-medium text-primary">{line.link.label}</Text>
        </Pressable>
      ) : null}
      {line.show ? (
        <Button
          size="sm"
          variant="ghost"
          accessibilityLabel={`Show ${line.agentName}'s work`}
          onPress={line.show}
        >
          <Text className="text-xs">Show</Text>
        </Button>
      ) : null}
    </View>
  );
}

function AttentionStack({
  lines,
  onReview,
}: {
  lines: ComposerNoticeLine[];
  onReview: (line: ComposerNoticeLine) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!lines.length) return null;
  if (lines.length === 1) return <NoticePill line={lines[0]!} onReview={onReview} />;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleContent>
        <View accessibilityLabel="Agents needing you" className="max-h-48">
          {lines.map((line) => (
            <NoticePill key={line.key} line={line} onReview={onReview} />
          ))}
        </View>
      </CollapsibleContent>
      <CollapsibleTrigger
        accessibilityLabel={`${lines.length} agents need you`}
        className="my-1 min-h-11 flex-row items-center justify-between gap-2 rounded-md border border-border bg-background px-3"
      >
        <View className="flex-row">
          {lines.slice(0, 3).map((line, index) => (
            <View key={line.key} className={index ? "-ml-1" : undefined}>
              <AgentAvatarView avatar={line.avatar} size="xs" />
            </View>
          ))}
        </View>
        <Text className="flex-1 text-sm font-medium" numberOfLines={1}>
          {lines.length} agents need you
        </Text>
        <Icon as={open ? ChevronDown : ChevronUp} className="size-4 text-muted-foreground" />
      </CollapsibleTrigger>
    </Collapsible>
  );
}

/** The decisions of one agent, one at a time, in a sheet over the conversation. */
function AttentionSheet({
  selection,
  onClose,
}: {
  selection: ComposerNoticeLine;
  onClose: () => void;
}) {
  const env = useAgentWorkEnv();
  const sheet = useRef<BottomSheetHandle>(null);
  const { needsYou, entries: all } = useNeedsYou(env.scope);
  const [selectedId, setSelectedId] = useState<string>();
  const entries = all.filter((entry) => selection.attentionIds?.includes(entry.id));
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries.at(0);
  const index = selected ? entries.indexOf(selected) : 0;
  const place = selected?.kind === "request" ? selected.request.place : undefined;
  const payload = selected?.kind === "request" ? selected.request.payload : undefined;
  const singleQuestion = payload?.type === "questions" && payload.questions.length === 1;
  const away = (next: () => void) => sheet.current?.close(next);
  const sheetEnv = {
    ...env,
    openLink: (link: Parameters<typeof env.openLink>[0]) => away(() => env.openLink(link)),
    openAgent: (id: string, target?: Parameters<typeof env.openAgent>[1]) =>
      away(() => env.openAgent(id, target)),
    openAgentSettings: (id: string, page: "running") => away(() => env.openAgentSettings(id, page)),
    openNeedsYou: (id?: string) => away(() => env.openNeedsYou(id)),
  };
  let body: ReactNode;
  if (needsYou.isError)
    body = (
      <CompactNotice
        icon={ArrowUpRight}
        title="We couldn’t refresh your decisions"
        description="Try again before responding."
        action={
          <Button variant="outline" size="sm" onPress={() => void needsYou.refetch()}>
            <Text>Try again</Text>
          </Button>
        }
      />
    );
  else if (selected)
    body = (
      <View className="gap-4">
        <View className="gap-2">
          {!singleQuestion ? (
            <Text className="text-base font-semibold" accessibilityRole="header">
              {selected.subject}
            </Text>
          ) : null}
          {place?.access === "visible" ? (
            <Pressable
              role="link"
              pressScale={false}
              onPress={() =>
                sheetEnv.openLink({
                  kind: "conversation",
                  conversationId: place.conversationId,
                  messageId: place.anchorMessageId ?? undefined,
                })
              }
              className="min-h-8 flex-row items-center gap-2 self-start"
            >
              <Text className="text-xs text-primary">In {place.conversationName}</Text>
              <Icon as={ArrowRight} className="size-3.5 text-primary" />
            </Pressable>
          ) : null}
        </View>
        <AttentionEntryBody key={selected.id} entry={selected} />
        {selected.kind === "agent" ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onPress={() => sheetEnv.openAgent(attentionAgent(selected).id, { view: "work" })}
          >
            <Text>Open agent’s work</Text>
            <Icon as={ArrowRight} className="size-4 text-foreground" />
          </Button>
        ) : null}
      </View>
    );
  else
    body = (
      <CompactNotice
        icon={Check}
        title="Nothing left to review"
        description="These decisions have been resolved or are no longer available."
        action={
          <Button size="sm" onPress={() => sheet.current?.close()}>
            <Text>Done</Text>
          </Button>
        }
      />
    );
  return (
    <BottomSheet ref={sheet} onClose={onClose}>
      <AgentWorkEnvProvider value={sheetEnv}>
        <BottomSheetHeader className="flex-row items-center gap-2 border-b border-border">
          <AgentAvatarView avatar={selection.avatar} size="xs" />
          <BottomSheetTitle className="shrink" numberOfLines={1}>
            {selection.agentName}
          </BottomSheetTitle>
          <Text className="text-xs text-muted-foreground">Needs you</Text>
        </BottomSheetHeader>
        <BottomSheetScrollView
          className="shrink"
          contentContainerClassName="p-4"
          keyboardShouldPersistTaps="handled"
        >
          {body}
        </BottomSheetScrollView>
        <View className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
          <Button variant="ghost" size="sm" onPress={() => sheetEnv.openNeedsYou(selected?.id)}>
            <Text>Open in Needs you</Text>
            <Icon as={ArrowUpRight} className="size-4 text-foreground" />
          </Button>
          {entries.length > 1 ? (
            <View accessibilityLabel="Decisions" className="flex-row items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel="Previous"
                disabled={index === 0}
                onPress={() => setSelectedId(entries[index - 1]!.id)}
              >
                <Icon as={ArrowLeft} className="size-4 text-foreground" />
              </Button>
              <Text className="text-xs text-muted-foreground">
                {index + 1} of {entries.length}
              </Text>
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel="Next"
                disabled={index === entries.length - 1}
                onPress={() => setSelectedId(entries[index + 1]!.id)}
              >
                <Icon as={ArrowRight} className="size-4 text-foreground" />
              </Button>
            </View>
          ) : null}
        </View>
      </AgentWorkEnvProvider>
    </BottomSheet>
  );
}

/**
 * What agents do in this pane, above the composer: decisions waiting for the owner, work whose
 * message is off screen, agents without a desktop, and other people's agents at work.
 */
export function ComposerNotice({
  lines,
  attention,
}: {
  lines: ComposerNoticeLine[];
  attention: ComposerNoticeLine[];
}) {
  const [selection, setSelection] = useState<ComposerNoticeLine | null>(null);
  const { exiting } = useListMotion("drop");
  const entering = useEnterMotion("rise");
  if (!lines.length && !attention.length && !selection) return null;
  return (
    <View accessibilityLabel="Agent status" accessibilityLiveRegion="polite" className="px-4">
      <AttentionStack lines={attention} onReview={(line) => setSelection({ ...line })} />
      {/* No layout transition: the composer moves with the keyboard, and a glide would lag it. */}
      {lines.map((line) => (
        <AnimatedView key={line.key} entering={entering} exiting={exiting}>
          <NoticePill line={line} />
        </AnimatedView>
      ))}
      {selection ? (
        <AttentionSheet selection={selection} onClose={() => setSelection(null)} />
      ) : null}
    </View>
  );
}
