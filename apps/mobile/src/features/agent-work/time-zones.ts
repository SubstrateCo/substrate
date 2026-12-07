import { knownTimeZone } from "@substrate/contracts/agent-work";
import { timeZones } from "@substrate/contracts/agent-work/presentation/routines/schedule";

/** Zones offered when the runtime cannot list every zone, as Hermes cannot. */
const commonZones = [
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Halifax",
  "America/Sao_Paulo",
  "Atlantic/Azores",
  "UTC",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Helsinki",
  "Europe/Moscow",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/**
 * The zones a person can choose: every zone where the runtime lists them, otherwise the current
 * zone, this device's zone and common zones. A typed zone the runtime knows is offered too.
 */
export function timeZoneChoices(current: string, query = "") {
  const typed = query.trim();
  const listed =
    "supportedValuesOf" in Intl
      ? timeZones(current)
      : [...new Set([current, Intl.DateTimeFormat().resolvedOptions().timeZone, ...commonZones])];
  const all =
    typed && knownTimeZone(typed) && !listed.includes(typed) ? [typed, ...listed] : listed;
  const needle = typed.toLowerCase();
  return all.filter((zone) => !needle || zone.toLowerCase().includes(needle));
}
