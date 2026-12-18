import { useMutation, useQuery } from "@tanstack/react-query";

import { createContext, useContext, useId, type ReactNode } from "react";

import { cancelMeetingRing, createMeetingRing } from "@/api/meetings/rings";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { MeetingCallBanner } from "@/components/meetings/ringing/meeting-call-banner";
import { useRingSound } from "@/components/meetings/ringing/use-ring-sound";
import { useOptionalMeetingSession } from "@/components/meetings/session/meeting-session-context";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import type { Conversation } from "@/lib/messaging/conversations";
import {
  meetingCallOutcomes,
  meetingRingListOptions,
  pendingMeetingRings,
  type MeetingCallOutcome,
} from "@/queries/meetings/rings";
import { useConversationMembers } from "@/queries/messaging/conversations/conversations";
import { useRealtimeLive } from "@/queries/realtime/health";
import { PhoneOutgoing } from "lucide-react";
import { toast } from "sonner";

export type MeetingOutgoingCallsProps = {
  organizationId: string;
  conversation: Conversation;
  callId: string;
  participantId: string;
  presentActorIds: string[];
};

function useMeetingOutgoingCalls(props: MeetingOutgoingCallsProps) {
  const { organizationId, conversation, callId, participantId, presentActorIds } = props;
  const live = useRealtimeLive(organizationId);
  const rings = useQuery(meetingRingListOptions(organizationId, conversation.id, callId, live));
  const list = rings.data?.rings ?? [];
  const now = useExpiryTime(list.map((r) => r.expiresAt));
  const pending = pendingMeetingRings(list, now);
  const outcomes = meetingCallOutcomes(list, now);
  const members = useConversationMembers(organizationId, conversation) ?? [];
  const absent = presentActorIds.length
    ? members.filter((m) => m.type === "human" && !presentActorIds.includes(m.actorId))
    : [];
  const refetch = () => void rings.refetch();
  const call = useMutation({
    mutationFn: async (actorIds: string[]) => {
      const results = await Promise.allSettled(
        actorIds.map((targetActorId) =>
          createMeetingRing({
            data: {
              organizationId,
              conversationId: conversation.id,
              callId,
              participantId,
              targetActorId,
              requestId: crypto.randomUUID(),
            },
          }),
        ),
      );
      if (results.length && results.every((r) => r.status === "rejected"))
        throw new Error("No one could be called.");
    },
    onError: (e) => toast.error(actionErrorMessage(e, "Couldn’t call them.")),
    onSettled: refetch,
  });
  const cancel = useMutation({
    mutationFn: () =>
      Promise.all(
        pending.map((r) => cancelMeetingRing({ data: { organizationId, ringId: r.id } })),
      ),
    onError: (e) => toast.error(actionErrorMessage(e, "Couldn’t stop calling.")),
    onSettled: refetch,
  });
  const nameOf = (id: string) => members.find((m) => m.actorId === id)?.name ?? "Someone";
  const ringActors = (actorIds: string[], sounds?: MeetingSoundController) => {
    void sounds?.activate();
    call.mutate(actorIds);
  };
  return { pending, outcomes, absent, call, cancel, nameOf, presentActorIds, ringActors };
}

const MeetingOutgoingCallsContext = createContext<ReturnType<
  typeof useMeetingOutgoingCalls
> | null>(null);

/** Shares one outgoing ring observer across the room status bar and absent-member list. */
export function MeetingOutgoingCalls({
  children,
  ...props
}: MeetingOutgoingCallsProps & { children: ReactNode }) {
  return (
    <MeetingOutgoingCallsContext value={useMeetingOutgoingCalls(props)}>
      {children}
    </MeetingOutgoingCallsContext>
  );
}

function unansweredText(outcomes: Map<string, MeetingCallOutcome>, nameOf: (id: string) => string) {
  const declined = [...outcomes].filter(([, o]) => o === "declined");
  const missed = [...outcomes].filter(([, o]) => o === "no-answer");
  if (declined.length === 1 && !missed.length) return `${nameOf(declined[0]![0])} declined.`;
  if (declined.length && !missed.length) return "Everyone declined.";
  return missed.length || declined.length ? "No one answered." : undefined;
}

export function MeetingCallStatus({ sounds: soundsProp }: { sounds?: MeetingSoundController }) {
  const state = useContext(MeetingOutgoingCallsContext);
  const session = useOptionalMeetingSession();
  const sounds = soundsProp ?? session?.sounds;
  const alone = state ? state.presentActorIds.length <= 1 : false;
  useRingSound(sounds, state && alone ? state.pending[0] : undefined, "outgoing");
  if (!state || (!alone && !state.pending.length)) return null;
  const { pending, outcomes, absent, call, cancel, nameOf, ringActors } = state;
  const names = pending.map((r) => nameOf(r.targetActorId));
  let title = "Waiting for others to join";
  if (names.length === 1) title = `Calling ${names[0]}…`;
  else if (names.length > 1) title = `Calling ${names.length} people…`;
  let detail: string | undefined;
  if (alone)
    detail = pending.length ? "Waiting for someone to join" : unansweredText(outcomes, nameOf);
  let actions: ReactNode;
  if (pending.length) {
    actions = (
      <Button
        variant="outline"
        size="sm"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate()}
      >
        Stop calling
      </Button>
    );
  } else if (absent.length) {
    actions = (
      <Button
        variant="outline"
        size="sm"
        disabled={call.isPending}
        onClick={() =>
          ringActors(
            absent.map((m) => m.actorId),
            sounds,
          )
        }
      >
        <PhoneOutgoing /> Call again
      </Button>
    );
  }
  return (
    <MeetingCallBanner
      icon={
        pending.length > 0 && (
          <PhoneOutgoing
            aria-hidden="true"
            className="size-3.5 shrink-0 text-primary motion-safe:animate-pulse"
          />
        )
      }
      title={title}
      detail={detail}
      actions={actions}
    />
  );
}

const outcomeLabels: Record<MeetingCallOutcome, string> = {
  calling: "Calling…",
  declined: "Declined",
  "no-answer": "No answer",
  answered: "Answered",
};

export function MeetingAbsentMembers({ sounds: soundsProp }: { sounds?: MeetingSoundController }) {
  const state = useContext(MeetingOutgoingCallsContext);
  const session = useOptionalMeetingSession();
  const sounds = soundsProp ?? session?.sounds;
  const headingId = useId();
  if (!state?.absent.length) return null;
  const { outcomes, absent, call, ringActors } = state;
  return (
    <section aria-labelledby={headingId} className="border-t pt-3">
      <div className="px-2 pb-1">
        <Heading level={3} variant="label" id={headingId}>
          Not in call
        </Heading>
      </div>
      <ul aria-labelledby={headingId}>
        {absent.map((member) => {
          const outcome = outcomes.get(member.actorId);
          return (
            <Item key={member.actorId} asChild size="xs">
              <li>
                <ItemMedia>
                  <PersonAvatar name={member.name} image={member.image} size="md" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{member.name}</ItemTitle>
                  {outcome && <ItemDescription>{outcomeLabels[outcome]}</ItemDescription>}
                </ItemContent>
                {outcome !== "calling" && (
                  <ItemActions>
                    <Button
                      variant="outline"
                      size="xs"
                      aria-label={`${outcome ? "Call again" : "Call"} ${member.name}`}
                      disabled={call.isPending}
                      onClick={() => ringActors([member.actorId], sounds)}
                    >
                      {outcome ? "Call again" : "Call"}
                    </Button>
                  </ItemActions>
                )}
              </li>
            </Item>
          );
        })}
      </ul>
    </section>
  );
}
