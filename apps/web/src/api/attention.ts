import { readResult } from "@substrate/contracts/http-result";

import { api } from "./client";

export const getAttention = (signal: AbortSignal) =>
  readResult(api.attention.$get({}, { init: { signal } }));
