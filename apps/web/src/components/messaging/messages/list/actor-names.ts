import { listNames } from "@substrate/contracts/messaging/timeline";

import type { ActorIdentity } from "@/lib/actors/identity";

export function actorNames(authors: readonly { actor: ActorIdentity }[]) {
  return listNames(authors.map(({ actor }) => actor.name));
}
