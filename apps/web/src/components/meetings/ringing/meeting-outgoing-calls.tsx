import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQuery } from "@tanstack/react-query";

import { createContext, useContext, useId, useState, type ReactNode } from "react";

import { api } from "@/api/client";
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
  const present = new Set(presentActorIds);
  const absent = present.size
    ? members.filter((m) => m.type === "human" && !present.has(m.actorId))
    : [];
  const refetch = () => void rings.refetch();
  const [failed, setFailed] = useState(() => new Map<string, string>());
  // A ring update or a participant joining can confirm a request whose response was lost.
  const confirmed = [...failed.keys()].filter(
    (id) => present.has(id) || outcomes.get(id) === "calling",
  );
  if (confirmed.length) {
    const next = new Map(failed);
    for (const id of confirmed) next.delete(id);
    setFailed(next);
  }
  const retries = failed.size ? absent.filter((m) => failed.has(m.actorId)) : [];
  const call = useMutation({
    meta: { errorMessage: "Couldn’t call them." },
    mutationFn: async (requests: { targetActorId: string; requestId: string }[]) => {
      const results = await Promise.allSettled(
        requests.map(async ({ targetActorId, requestId }) =>
          readResult(
            api.meetings.rings.create.$post({
              json: {
                organizationId,
                conversationId: conversation.id,
                callId,
                participantId,
                targetActorId,
                requestId,
              },
            }),
          ),
        ),
      );
      return results;
    },
    onSuccess: (results, requests) => {
      setFailed((previous) => {
        const next = new Map(previous);
        requests.forEach(({ targetActorId, requestId }, i) => {
          if (results[i]!.status === "rejected") next.set(targetActorId, requestId);
          else next.delete(targetActorId);
        });
        return next;
      });
    },
    onSettled: refetch,
  });
  const cancel = useMutation({
    meta: { errorMessage: "Couldn’t stop calling." },
    mutationFn: () =>
      Promise.all(
        pending.map((r) =>
          readResult(api.meetings.rings.cancel.$post({ json: { organizationId, ringId: r.id } })),
        ),
      ),
    onSettled: refetch,
  });
  const nameOf = (id: string) => members.find((m) => m.actorId === id)?.name ?? "Someone";
  const ringActors = (actorIds: string[], sounds?: MeetingSoundController) => {
    void sounds?.activate();
    call.mutate(
      actorIds.map((targetActorId) => ({
        targetActorId,
        requestId: failed.get(targetActorId) ?? crypto.randomUUID(),
      })),
    );
  };
  return {
    pending,
    outcomes,
    absent,
    call,
    cancel,
    nameOf,
    presentActorIds,
    ringActors,
    retries,
    failed,
  };
}

type OutgoingCalls = ReturnType<typeof useMeetingOutgoingCalls>;
const MeetingOutgoingCallsContext = createContext<OutgoingCalls | null>(null);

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

function callTitle({ pending, nameOf, retries }: OutgoingCalls) {
  if (pending.length === 1) return `Calling ${nameOf(pending[0]!.targetActorId)}…`;
  if (pending.length > 1) return `Calling ${pending.length} people…`;
  return retries.length ? "Call unconfirmed" : "Waiting for others to join";
}

function callDetail({ pending, retries, outcomes, nameOf }: OutgoingCalls, alone: boolean) {
  if (retries.length) return `Couldn’t confirm: ${retries.map((m) => m.name).join(", ")}.`;
  if (alone)
    return pending.length ? "Waiting for someone to join" : unansweredText(outcomes, nameOf);
}

function callActions(
  { pending, absent, call, cancel, ringActors, retries }: OutgoingCalls,
  sounds?: MeetingSoundController,
) {
  const stop = pending.length > 0 && (
    <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
      Stop calling
    </Button>
  );
  if (!retries.length && (stop || !absent.length)) return stop;
  const targets = retries.length ? retries : absent;
  const ring = (
    <Button
      variant="outline"
      size="sm"
      disabled={call.isPending}
      onClick={() =>
        ringActors(
          targets.map((m) => m.actorId),
          sounds,
        )
      }
    >
      {retries.length ? (
        "Retry"
      ) : (
        <>
          <PhoneOutgoing /> Call again
        </>
      )}
    </Button>
  );
  return retries.length ? (
    <div className="flex gap-2">
      {stop}
      {ring}
    </div>
  ) : (
    ring
  );
}

export function MeetingCallStatus({ sounds: soundsProp }: { sounds?: MeetingSoundController }) {
  const state = useContext(MeetingOutgoingCallsContext);
  const session = useOptionalMeetingSession();
  const sounds = soundsProp ?? session?.sounds;
  const alone = state ? state.presentActorIds.length <= 1 : false;
  useRingSound(sounds, alone ? state?.pending[0] : undefined, "outgoing");
  if (!state || (!alone && !state.pending.length && !state.retries.length)) return null;
  return (
    <MeetingCallBanner
      icon={
        state.pending.length > 0 && (
          <PhoneOutgoing
            aria-hidden="true"
            className="size-3.5 shrink-0 text-primary motion-safe:animate-pulse"
          />
        )
      }
      title={callTitle(state)}
      detail={callDetail(state, alone)}
      actions={callActions(state, sounds)}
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
  const { outcomes, absent, call, ringActors, failed } = state;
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
          const retry = failed.has(member.actorId);
          let label = outcome ? "Call again" : "Call";
          if (retry) label = "Retry";
          return (
            <Item key={member.actorId} asChild size="xs">
              <li>
                <ItemMedia>
                  <PersonAvatar name={member.name} image={member.image} size="md" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{member.name}</ItemTitle>
                  {retry ? (
                    <ItemDescription>Call unconfirmed</ItemDescription>
                  ) : (
                    outcome && <ItemDescription>{outcomeLabels[outcome]}</ItemDescription>
                  )}
                </ItemContent>
                {outcome !== "calling" && (
                  <ItemActions>
                    <Button
                      variant="outline"
                      size="xs"
                      aria-label={`${label} ${member.name}`}
                      disabled={call.isPending}
                      onClick={() => ringActors([member.actorId], sounds)}
                    >
                      {label}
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
