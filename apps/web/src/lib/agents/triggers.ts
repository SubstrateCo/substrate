export function homeDeviceLabel(
  device: { name: string; online: boolean; current: boolean } | null,
) {
  if (!device) return "No desktop yet";
  if (device.current) return `${device.name} (this device)`;
  return `${device.name} (${device.online ? "online" : "offline"})`;
}
