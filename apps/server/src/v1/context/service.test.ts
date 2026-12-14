import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { createCommittedPublisher } from "../../shared/committed";
import { scopeFixture } from "../../test-support";
import { createContextService } from "./service";
import { expect, mock, test } from "bun:test";

test("opening a record discussion publishes its hints and returns the conversation ID", async () => {
  const scope = scopeFixture();
  const entityId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const hints: RealtimeHint[] = [
    { audience: realtimeKeys.conversation(conversationId), domain: "messaging" },
  ];
  const target = {
    conversationId,
    threadId: null,
    kind: "conversation" as const,
    unavailable: false,
  };
  const discussion = mock(async () => ({ result: target, hints }));
  const publish = mock(async (_hints: RealtimeHint[]) => {});
  scope.repositories = {
    ...scope.repositories,
    context: { ...scope.repositories.context, openDiscussion: discussion },
  };
  const service = createContextService({
    publish: createCommittedPublisher({
      publish,
      sharingMail: { trigger: () => {} },
      push: { trigger: () => {}, queueAgentWork: () => {} },
      routines: { wake: () => {} },
      analytics: { track: () => {} },
    }),
  });
  expect(
    await service.openDiscussion(scope, { organizationId: scope.organizationId, entityId }),
  ).toEqual({ success: true, data: target });
  expect(discussion).toHaveBeenCalledWith(entityId);
  expect(publish).toHaveBeenCalledWith(hints, undefined);
});
