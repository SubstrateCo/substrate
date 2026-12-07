import type { PushEnvironment } from "@/features/notifications/push-state";

/** The Expo web preview has no native push; the settings show it as unsupported. */
export async function ensureAlertChannel() {}

export async function readPushEnvironment(
  _userId: string,
  serverSends: boolean,
): Promise<PushEnvironment> {
  return {
    serverSends,
    projectId: null,
    canReceive: false,
    permission: "undetermined",
    owned: false,
  };
}

export async function enablePush(_userId: string, _sessionId: string) {}

export async function disablePush() {}

export async function unregisterPush() {}

export async function syncPush(_userId: string, _sessionId: string) {}

export function openPushSettings() {}
