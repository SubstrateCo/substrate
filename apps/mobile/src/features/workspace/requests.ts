import type { AgentNeedsYou } from "@substrate/contracts/agent-work";
import type { RecordLabel } from "@substrate/contracts/context/input";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";

type Workspace = { organizationId: string };
const init = (signal?: AbortSignal) => ({ init: { signal } });

export const workspaceRequests = {
  apps: (query: Workspace, signal?: AbortSignal) =>
    readResult(api.organizations.apps.$get({ query }, init(signal))),
  attention: (signal?: AbortSignal) => readResult(api.attention.$get({}, init(signal))),
  needsYou: (query: Workspace, signal?: AbortSignal) =>
    // SAFETY: the route returns `AgentNeedsYou`; its stored tool inputs are too deep for Hono's
    // inferred JSON type, so the result is named here.
    readResult<AgentNeedsYou>(
      api["agent-work"]["needs-you"].$get({ query }, init(signal)) as Promise<never>,
    ),
  saveTimeZone: (timeZone: string) =>
    readResult(api.notifications.preferences.$patch({ json: { timeZone } })),
  recordLabels: async (
    json: Workspace & { ids: string[] },
    signal?: AbortSignal,
  ): Promise<RecordLabel[]> => {
    const result = await readResult(api.context["record-labels"].$post({ json }, init(signal)));
    return result.items;
  },
};
