import { contextEntityTypes } from "@substrate/contracts/context/input";
import { accessNotificationKinds } from "@substrate/contracts/notifications/alerts";

import {
  precomputedEntityReadable,
  type PrecomputedAccessColumns,
} from "../../core/permissions/visibility";
import { notifications } from "./schema";
import { inArray, or, type SQLWrapper } from "drizzle-orm";

/** Access notices remain as safe placeholders after access is lost. Other record notices do not. */
export function precomputedNotificationRecordVisible(
  access: PrecomputedAccessColumns,
  kindColumn: SQLWrapper = notifications.kind,
  entityIdColumn: SQLWrapper = notifications.entityId,
) {
  return or(
    inArray(kindColumn, accessNotificationKinds),
    precomputedEntityReadable(access, entityIdColumn, "view", contextEntityTypes),
  )!;
}
