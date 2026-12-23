import { libraryRecordTypes } from "@substrate/contracts/files/library";

import { permissionRepository } from "../../core/permissions/repository";
import type { PermissionLevel, RepositoryContext } from "../../core/repository-context";
import { changeResourceAccess } from "./access-changes";

/** Product grant writes include activity and notifications in the caller's transaction. */
export function sharingPermissionsRepository(context: RepositoryContext) {
  const permissions = permissionRepository(context, changeResourceAccess);
  return {
    ...permissions,
    shareFile(input: { entityId: string; actorEntityId: string; level: PermissionLevel | null }) {
      return input.level
        ? permissions.grant({ ...input, level: input.level, type: libraryRecordTypes })
        : permissions.revoke({
            entityId: input.entityId,
            actorEntityId: input.actorEntityId,
            type: libraryRecordTypes,
          });
    },
  };
}
