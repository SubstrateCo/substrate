import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { inboxZeroRepository } from "../inbox-zero/repository";
import { hasOwnerRequest } from "./agent-work/owner-request";
import type { ServerTurn } from "./execution/turn";

export async function requireInboxZeroOwnerRequest(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  turn?: ServerTurn,
) {
  if (!turn || turn.kind !== "interactive" || !(await hasOwnerRequest(ctx.db, identity, turn)))
    throw new ValidationError(
      "Only a current owner request can change personal Inbox Zero settings. Leave the settings unchanged until your owner asks.",
    );
}

export function mcpInboxZeroTools(ctx: RepositoryContext) {
  const repository = inboxZeroRepository(ctx);
  return {
    list: (input: McpInput<"list_inbox_zero">) => repository.list(input),
    configure: ({ requestId: _requestId, ...input }: McpInput<"configure_inbox_zero">) =>
      repository.configure(input),
  };
}
