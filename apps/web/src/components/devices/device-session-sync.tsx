import { useDeviceSessionSync } from "@/queries/device/sync";
import "@/api/device/controllers";

export function DeviceSessionSync({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string;
}) {
  useDeviceSessionSync(userId, organizationId);
  return null;
}
