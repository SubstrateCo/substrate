import type { QueryClient } from "@tanstack/react-query";

export async function signOutAndClear(client: QueryClient, signOut: () => Promise<void>) {
  await client.cancelQueries();
  client.clear();
  await signOut();
}
