import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { InterfaceSnapshot, InterfaceSummary } from "@substrate/contracts/interfaces";

import { api, jsonRequest } from "../client";

export interface InterfaceShareMissingSource {
  tableId: string | null;
  name: string | null;
  optional: boolean;
  canGrant: boolean;
}

export interface InterfaceSharePreview {
  ready: boolean;
  missing: InterfaceShareMissingSource[];
}

export const listInterfaces = async ({
  data,
  signal,
}: ApiInput<{ organizationId: string }>): Promise<{ interfaces: InterfaceSummary[] }> =>
  readResult(api.interfaces.$get({ query: data }, { init: { signal } }));

export const getInterfaceSnapshot = async ({
  data,
  signal,
}: ApiInput<{ organizationId: string; interfaceId: string }>): Promise<InterfaceSnapshot> => {
  // SAFETY: Hono's client cannot expand recursive InterfaceNode types; the server validates InterfaceSnapshot before responding.
  return readResult(
    api.interfaces[":interfaceId"].$get(
      { param: { interfaceId: data.interfaceId }, query: { organizationId: data.organizationId } },
      { init: { signal } },
    ),
  ) as Promise<InterfaceSnapshot>;
};

export const previewInterfaceShare = async ({
  data,
  signal,
}: ApiInput<{
  organizationId: string;
  interfaceId: string;
  actorEntityId: string;
}>): Promise<InterfaceSharePreview> =>
  readResult(
    api.interfaces[":interfaceId"]["share-preview"].$get(
      {
        param: { interfaceId: data.interfaceId },
        query: { organizationId: data.organizationId, actorEntityId: data.actorEntityId },
      },
      { init: { signal } },
    ),
  );

export const shareInterface = jsonRequest(api.interfaces.share.$post);
