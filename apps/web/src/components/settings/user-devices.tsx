import { DeviceManagement } from "@/components/devices/device-management";

export function UserDevices({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string | null;
}) {
  return <DeviceManagement userId={userId} organizationId={organizationId} />;
}
