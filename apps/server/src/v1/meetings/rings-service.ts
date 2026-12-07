import type {
  meetingRingCancelInput,
  meetingRingCreateInput,
  meetingCallInput,
  meetingRingRespondInput,
} from "@substrate/contracts/meetings";
import type { workspaceInput } from "@substrate/contracts/workspace";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

/** Clients measure a ring's remaining lifetime from the server clock, not their own. */
const withServerNow = <T extends object>(result: T) => ({
  ...result,
  serverNow: new Date().toISOString(),
});

export function createMeetingRingService({ publish }: { publish: CommittedPublisher }) {
  return {
    create(this: void, scope: WorkspaceScope, input: z.output<typeof meetingRingCreateInput>) {
      return serviceResult(() => scope.repositories.meetingRings.create(input).then(publish));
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
      return serviceResult(() => scope.repositories.meetingRings.respond(input).then(publish));
    },
    cancel(this: void, scope: WorkspaceScope, input: z.output<typeof meetingRingCancelInput>) {
      return serviceResult(() => scope.repositories.meetingRings.cancel(input).then(publish));
    },
  };
}

export type MeetingRingService = ReturnType<typeof createMeetingRingService>;
