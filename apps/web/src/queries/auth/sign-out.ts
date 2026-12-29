import type { QueryClient } from "@tanstack/react-query";

import { clearDeviceSession } from "@/api/device/runtime";
import { clearSavedDrafts } from "@/lib/saved-drafts";

export async function signOutAndClear(
  client: QueryClient,
  signOut: () => Promise<void>,
  desktop: boolean,
) {
  clearDeviceSession();
  let revocationError: unknown;
  try {
    await signOut();
  } catch (error) {
    // The native plugin clears local credentials before attempting server revocation.
    if (!desktop) throw error;
    revocationError = error;
  }
  await client.cancelQueries();
  client.clear();
  await clearSavedDrafts();
  return { revocationError };
}
