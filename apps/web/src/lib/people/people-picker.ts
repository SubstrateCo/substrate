import { externalProviders } from "@substrate/contracts/external-assistants";
import type {
  PickedRecipient,
  PickerAgent,
  PickerPerson,
} from "@substrate/contracts/people/picker";

import type { ActorIdentity } from "@/lib/actors/identity";
import { z } from "zod";

const emailSchema = z.email().max(320);

export function isEmailAddress(value: string) {
  return emailSchema.safeParse(value.trim()).success;
}

const normalize = (value: string) => value.trim().toLowerCase();

export function recipientFor(
  text: string,
  people: readonly PickerPerson[],
  allowEmail: boolean,
): PickedRecipient | undefined {
  return resolveRecipient(text, allowEmail, (email) =>
    people.find((candidate) => normalize(candidate.email) === email),
  );
}

function resolveRecipient(
  text: string,
  allowEmail: boolean,
  findPerson: (email: string) => PickerPerson | undefined,
): PickedRecipient | undefined {
  const email = normalize(text);
  if (!isEmailAddress(email)) return undefined;
  const person = findPerson(email);
  if (person) return { email, person };
  return allowEmail ? { email } : undefined;
}

const tokensOf = (text: string) => text.split(/[,;\s]+/).filter(Boolean);

export function addTypedRecipients(
  value: readonly PickedRecipient[],
  text: string,
  people: readonly PickerPerson[],
  { allowEmail = true, max }: { allowEmail?: boolean; max?: number } = {},
) {
  const additions: PickedRecipient[] = [];
  const rest: string[] = [];
  const tokens = tokensOf(text);
  const seen = new Set(value.map((entry) => entry.email));
  const byEmail = new Map<string, PickerPerson>();
  let next = 0;
  function findPerson(email: string) {
    while (!byEmail.has(email) && next < people.length) {
      const person = people[next++]!;
      const key = normalize(person.email);
      if (!byEmail.has(key)) byEmail.set(key, person);
    }
    return byEmail.get(email);
  }
  for (const token of tokens) {
    const recipient =
      tokens.length === 1
        ? recipientFor(token, people, allowEmail)
        : resolveRecipient(token, allowEmail, findPerson);
    if (!recipient) rest.push(token);
    else if (!seen.has(recipient.email)) {
      seen.add(recipient.email);
      additions.push(recipient);
    }
  }
  if (max !== undefined && value.length + additions.length > max) {
    return { value: [...value], rest: tokens.join(", "), overflow: true };
  }
  return { value: [...value, ...additions], rest: rest.join(", "), overflow: false };
}

export function limitMessage(max: number) {
  return max === 1 ? "Choose one person." : `Choose up to ${max} people.`;
}

export function unfinishedRecipientMessage(text: string, limit?: string) {
  const unfinished = text.trim();
  if (!unfinished) return undefined;
  if (limit && tokensOf(unfinished).every(isEmailAddress)) return limit;
  return `“${unfinished}” isn’t a complete email address. Finish it or clear it.`;
}

export function recipientEmails(value: readonly PickedRecipient[]) {
  return value.flatMap((recipient) => (recipient.email ? [recipient.email] : []));
}

export function recipientAgentIds(value: readonly PickedRecipient[]) {
  return value.flatMap((recipient) => (recipient.agent ? [recipient.agent.id] : []));
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Counts chosen people and agents apart, such as "3 people and 1 agent". */
export function recipientSummary(value: readonly PickedRecipient[]) {
  const agents = value.filter((recipient) => recipient.agent).length;
  const people = value.length - agents;
  return [
    people ? plural(people, "person", "people") : "",
    agents ? plural(agents, "agent", "agents") : "",
  ]
    .filter(Boolean)
    .join(" and ");
}

export function recipientKey(recipient: PickedRecipient) {
  return recipient.agent ? `agent:${recipient.agent.id}` : recipient.email;
}

/**
 * The provider of a picked external assistant. Pickers pass `OwnAgentTarget`s, which carry it
 * beyond the `PickerAgent` fields; an internal agent has none.
 */
function pickedProvider(agent: PickerAgent) {
  const value = "provider" in agent ? agent.provider : null;
  return externalProviders.find((provider) => provider === value) ?? null;
}

/**
 * Whether a picked agent has not connected yet: an external assistant that is on but has not
 * made its first contact. Pickers pass `OwnAgentTarget`s, which carry it; others never wait.
 */
export function pickedNotConnected(agent: PickerAgent) {
  return "connected" in agent && agent.connected === false;
}

export function recipientActor(recipient: PickedRecipient): ActorIdentity | null {
  if (recipient.agent)
    return {
      kind: "agent",
      name: recipient.agent.name,
      avatar: recipient.agent.avatar,
      provider: pickedProvider(recipient.agent),
    };
  if (recipient.person)
    return { kind: "person", name: recipient.person.name, image: recipient.person.image ?? null };
  return null;
}
