/**
 * Whether to store this device's time zone on the account. `stored` is undefined until the
 * attention summary loads, and null when the account has none. Each zone is sent once.
 */
export function timeZoneToSave(
  stored: string | null | undefined,
  device: string,
  alreadySent: string | undefined,
) {
  return stored !== undefined && stored !== device && alreadySent !== device;
}
