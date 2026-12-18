import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import type { ActorType } from "@substrate/contracts/records";

import { providerKindLabel } from "@/lib/external-assistants/providers";

export type ActorIdentity =
  | { kind: "person"; name: string; image: string | null }
  | {
      kind: "agent";
      name: string;
      avatar: AgentAvatarCode | null;
      /** Set for an external assistant; internal agents have none. */
      provider?: ExternalProvider | null;
    };

export type TypedActor = {
  type?: ActorType;
  name: string;
  image?: string | null;
  avatar?: AgentAvatarCode | null;
  provider?: ExternalProvider | null;
};

export function actorIdentity({ type, name, image, avatar, provider }: TypedActor): ActorIdentity {
  if (type === "agent")
    return { kind: "agent", name, avatar: avatar ?? null, provider: provider ?? null };
  return { kind: "person", name, image: image ?? null };
}

export function actorKindLabel(actor: ActorIdentity) {
  if (actor.kind !== "agent") return "Person";
  return actor.provider ? providerKindLabel(actor.provider) : "Agent";
}

export function actorLabel(actor: ActorIdentity | null | undefined, name = actor?.name ?? "") {
  return actor?.kind === "agent" ? `${name}, ${actorKindLabel(actor)}` : name;
}
