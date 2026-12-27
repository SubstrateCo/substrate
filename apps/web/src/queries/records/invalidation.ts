import { recordAspects, type RecordAspect } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import type { QueryClient } from "@tanstack/react-query";

import { invalidateTargets } from "../targets";
import { recordTargets } from "./targets";

export function invalidateRecord(
  client: QueryClient,
  organizationId: string,
  entityType: EntityType,
  entityId: string,
  aspects: RecordAspect[] = [...recordAspects],
  location: string | null = null,
) {
  return invalidateTargets(
    client,
    recordTargets(organizationId, { entityType, entityId, aspects, location }),
  );
}
