import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { PresenceCall } from "@substrate/contracts/presence";

import { api } from "../client";

export const getPresenceCall = async ({
  data,
  signal,
}: ApiInput<{ organizationId: string; actorId: string }>): Promise<PresenceCall> =>
  readResult(api.presence.call.$get({ query: data }, { init: { signal } }));
