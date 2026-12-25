import type {
  AgentNeedsYou,
  ownerScopeInput,
  respondRequestInput,
  ProposalDecision,
} from "@substrate/contracts/agent-work";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get } from "../client";
import { readWorkResult } from "./work";
import type { z } from "zod";

const routes = api["agent-work"];

export const getNeedsYou = ({
  data,
  signal,
}: ApiInput<z.input<typeof ownerScopeInput>>): Promise<AgentNeedsYou> =>
  readWorkResult<AgentNeedsYou>(routes["needs-you"].$get({ query: data }, { init: { signal } }));

export const listAgentStatus = get(routes.status.$get);

type RequestAction<T> = ApiInput<T & { requestId: string }>;

const decideProposal =
  (decision: ProposalDecision) =>
  ({
    data: { requestId, ...json },
    signal,
  }: RequestAction<z.input<typeof ownerScopeInput>>): Promise<void> =>
    readResult(
      routes.requests[":id"][decision].$post(
        { param: { id: requestId }, json },
        { init: { signal } },
      ),
    ).then(() => undefined);

export const respondToRequest = ({
  data: { requestId, ...json },
  signal,
}: RequestAction<z.input<typeof respondRequestInput>>): Promise<void> =>
  readResult(
    routes.requests[":id"].respond.$post({ param: { id: requestId }, json }, { init: { signal } }),
  ).then(() => undefined);

export const approveProposal = decideProposal("approve");
export const declineProposal = decideProposal("decline");
