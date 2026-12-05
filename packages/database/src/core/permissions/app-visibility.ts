import { coreAppIds, requiredAppsForEntityType, type AppId } from "@substrate/contracts/apps";

import { organizationApps } from "../apps/schema";
import { entityType } from "../entities/type";
import { sql, type SQLWrapper } from "drizzle-orm";

export function appEnabledCondition(organizationId: string | SQLWrapper, app: AppId) {
  if (coreAppIds.some((core) => core === app)) return sql`true`;
  return sql`EXISTS (
    SELECT 1 FROM ${organizationApps} app_access
    WHERE app_access.organization_id = ${organizationId}
      AND app_access.app_id = ${app} AND app_access.enabled
  )`;
}

// One row per entity type and optional app it needs. The values come from the enum and the app
// registry, so the statement text is the same for every call.
const gatedTypes = entityType.enumValues.flatMap((value) =>
  requiredAppsForEntityType(value).map((app) => `('${value}'::entity_type, '${app}')`),
);
const gatedTypeList = sql.raw(gatedTypes.join(", "));

/**
 * The type's apps are all enabled in the organization. One subquery lists the gated types with an
 * app that is not enabled; it is evaluated once per statement when the organization is a value.
 * Neither column can be NULL, so NOT IN has no NULL cases.
 */
export function entityAppsEnabled(organizationId: string | SQLWrapper, type: SQLWrapper) {
  if (!gatedTypes.length) return sql`true`;
  return sql`${type} NOT IN (SELECT gated.entity_type FROM (VALUES ${gatedTypeList}) gated(entity_type, app_id)
    WHERE gated.app_id NOT IN (SELECT app_access.app_id FROM ${organizationApps} app_access
      WHERE app_access.organization_id = ${organizationId} AND app_access.enabled))`;
}
