import { useMutation, useQuery } from "@tanstack/react-query";

import { createContext, useContext, useId, type ReactNode } from "react";

import { cancelMeetingRing, createMeetingRing } from "@/api/meetings/rings";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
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
  /** Actors in the call now, including you. */
  presentActorIds: string[];
};

/** Your rings in this call, the members not in it, and actions to call them again. */
function useMeetingOutgoingCalls({
  organizationId,
  conversation,
  callId,
  participantId,
  presentActorIds,
}: MeetingOutgoingCallsProps) {
  const live = useRealtimeLive(organizationId);
  const rings = useQuery(meetingRingListOptions(organizationId, conversation.id, callId, live));
  const list = rings.data?.rings ?? [];
  // A ring ends at its expiry without a fetch: show "No answer" then.
  const now = useExpiryTime(list.map((ring) => ring.expiresAt));
  const pending = pendingMeetingRings(list, now);
  const outcomes = meetingCallOutcomes(list, now);
  const members = useConversationMembers(organizationId, conversation) ?? [];
  // Until the call lists anyone, you could show as absent from your own call.
  const absent = presentActorIds.length
    ? members.filter(
        (member) => member.type === "human" && !presentActorIds.includes(member.actorId),
      )
    : [];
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
      if (results.length && results.every((result) => result.status === "rejected"))
        throw new Error("No one could be called.");
    },
    onError: (error) => toast.error(actionErrorMessage(error, "Couldn’t call them.")),
    onSettled: () => {
      void rings.refetch();
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      Promise.all(
        pending.map((ring) => cancelMeetingRing({ data: { organizationId, ringId: ring.id } })),
      ),
    onError: (error) => toast.error(actionErrorMessage(error, "Couldn’t stop calling.")),
    onSettled: () => {
      void rings.refetch();
    },
  });
  const nameOf = (actorId: string) =>
    members.find((member) => member.actorId === actorId)?.name ?? "Someone";
  return { pending, outcomes, absent, call, cancel, nameOf, presentActorIds };
}

type MeetingOutgoingCallsState = ReturnType<typeof useMeetingOutgoingCalls>;

const MeetingOutgoingCallsContext = createContext<MeetingOutgoingCallsState | null>(null);

/** Shares one outgoing ring observer across the room status bar and absent-member list. */
export function MeetingOutgoingCalls({
  children,
  ...props
}: MeetingOutgoingCallsProps & { children: ReactNode }) {
  const state = useMeetingOutgoingCalls(props);
  return (
    <MeetingOutgoingCallsContext.Provider value={state}>
      {children}
    </MeetingOutgoingCallsContext.Provider>
  );
}

function callingText(names: string[]) {
  if (names.length === 1) return `Calling ${names[0]}…`;
  return `Calling ${names.length} people…`;
}

function unansweredText(outcomes: Map<string, MeetingCallOutcome>, nameOf: (id: string) => string) {
  const declined = [...outcomes].filter(([, outcome]) => outcome === "declined");
  const missed = [...outcomes].filter(([, outcome]) => outcome === "no-answer");
  if (declined.length === 1 && !missed.length) return `${nameOf(declined[0]![0])} declined.`;
  if (declined.length && !missed.length) return "Everyone declined.";
  if (missed.length || declined.length) return "No one answered.";
  return undefined;
}

/**
 * The call's state in the room's status row. While you are alone it shows that you are waiting,
 * who is being called, and plays the ringback. It shows nothing once the call is connected and
 * nobody is still being called.
 */
export function MeetingCallStatus({ sounds: soundsProp }: { sounds?: MeetingSoundController }) {
  const state = useContext(MeetingOutgoingCallsContext);
  const session = useOptionalMeetingSession();
  const sounds = soundsProp ?? session?.sounds;
  const alone = state ? state.presentActorIds.length <= 1 : false;
  useRingSound(sounds, state && alone ? state.pending[0] : undefined, "outgoing");
  if (!state || (!alone && !state.pending.length)) return null;
  const { pending, outcomes, absent, call, cancel, nameOf } = state;
  const names = pending.map((ring) => nameOf(ring.targetActorId));
  let detail: string | undefined;
  if (alone)
    detail = pending.length ? "Waiting for someone to join" : unansweredText(outcomes, nameOf);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <p role="status" className="flex min-w-0 flex-1 items-center gap-2 text-xs">
        {pending.length > 0 && (
          <PhoneOutgoing
            aria-hidden="true"
            className="size-3.5 shrink-0 text-primary motion-safe:animate-pulse"
          />
        )}
        <span className="shrink-0 font-medium">
          {pending.length ? callingText(names) : "Waiting for others to join"}
        </span>
        {detail && <span className="truncate text-muted-foreground">{detail}</span>}
      </p>
      {pending.length > 0 ? (
        <Button
          variant="outline"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate()}
        >
          Stop calling
        </Button>
      ) : (
        absent.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={call.isPending}
            onClick={() => {
              void sounds?.activate();
              call.mutate(absent.map((member) => member.actorId));
            }}
          >
            <PhoneOutgoing />
            Call again
          </Button>
        )
      )}
    </div>
  );
}

const outcomeLabels: Record<MeetingCallOutcome, string> = {
  calling: "Calling…",
  declined: "Declined",
  "no-answer": "No answer",
  answered: "Answered",
};

/** Members who are not in the call, with how your last call to each went. */
export function MeetingAbsentMembers({ sounds: soundsProp }: { sounds?: MeetingSoundController }) {
  const state = useContext(MeetingOutgoingCallsContext);
  const session = useOptionalMeetingSession();
  const sounds = soundsProp ?? session?.sounds;
  const headingId = useId();
  if (!state?.absent.length) return null;
  const { outcomes, absent, call } = state;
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
                      onClick={() => {
                        void sounds?.activate();
                        call.mutate([member.actorId]);
                      }}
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
