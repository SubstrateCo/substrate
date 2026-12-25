import type {
  meetingRingCancelInput,
  meetingRingCreateInput,
  meetingCallInput,
  meetingRingRespondInput,
} from "@substrate/contracts/meetings";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

/** Clients measure a ring's remaining lifetime from the server clock, not their own. */
const withServerNow = <T extends object>(result: T) => ({
  ...result,
  serverNow: new Date().toISOString(),
});

export function createMeetingRingService({ publish }: { publish: CommittedPublisher }) {
  const mutate = committedMutation(publish);
  return {
    create(this: void, scope: WorkspaceScope, input: z.output<typeof meetingRingCreateInput>) {
      return mutate(() => scope.repositories.meetingRings.create(input));
    },
    inbox(this: void, scope: WorkspaceScope, _input: z.output<typeof workspaceInput>) {
      return serviceResult(() =>
        scope.repositories.meetingRings.inbox().then(publish).then(withServerNow),
      );
    },
    list(this: void, scope: WorkspaceScope, input: z.output<typeof meetingCallInput>) {
      return serviceResult(() =>
        scope.repositories.meetingRings.list(input).then(publish).then(withServerNow),
      );
    },
    respond(this: void, scope: WorkspaceScope, input: z.output<typeof meetingRingRespondInput>) {
      return mutate(() => scope.repositories.meetingRings.respond(input));
    },
    cancel(this: void, scope: WorkspaceScope, input: z.output<typeof meetingRingCancelInput>) {
      return mutate(() => scope.repositories.meetingRings.cancel(input));
    },
  };
}

export type MeetingRingService = ReturnType<typeof createMeetingRingService>;
