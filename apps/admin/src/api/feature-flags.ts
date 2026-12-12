import type { FlagWrite } from "@substrate/contracts/feature-flags";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "./client";

const flags = api.operator["feature-flags"];
export const listFlags = (signal: AbortSignal) => readResult(flags.$get({}, { init: { signal } }));
export const flagDetail = (key: string, signal: AbortSignal) =>
  readResult(flags[":key"].$get({ param: { key } }, { init: { signal } }));
export const organizationFlags = (organizationId: string, signal: AbortSignal) =>
  readResult(
    api.operator.organizations[":organizationId"]["feature-flags"].$get(
      { param: { organizationId } },
      { init: { signal } },
    ),
  );
export const writeFlag = (key: string, json: FlagWrite) =>
  readResult(flags[":key"].$post({ param: { key }, json }));
export type Definition = Awaited<ReturnType<typeof listFlags>>[number];
export type Detail = Awaited<ReturnType<typeof flagDetail>>;
