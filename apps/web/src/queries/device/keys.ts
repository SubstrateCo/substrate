import type { QueryKey } from "@tanstack/react-query";

import type { DeviceConnectionScope } from "@/api/device/runtime";

/** Only device data keys carry this full identity segment. Platform data is separate. */
export function matchesDeviceQuery(
  queryKey: QueryKey,
  scope: DeviceConnectionScope,
  organizationId?: string,
) {
  return queryKey.some((part, index) => {
    const principal =
      part === "device" &&
      queryKey[index + 1] === scope.platformOrigin &&
      queryKey[index + 2] === scope.userId;
    const workspace = organizationId === undefined || queryKey[index + 3] === organizationId;
    return principal && workspace && queryKey[index + 4] === scope.deviceId;
  });
}
