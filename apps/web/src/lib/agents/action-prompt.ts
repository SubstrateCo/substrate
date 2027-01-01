import type { AgentConfiguration, AgentOptionalAppId } from "@substrate/contracts/agents";
import {
  referenceToken,
  referenceTokenPattern,
  type ReferenceKind,
} from "@substrate/contracts/messaging/references";

type PromptReference = { id: string; kind: ReferenceKind; label: string };

export class ActionPromptError extends Error {
  constructor(readonly userMessage: string) {
    super(userMessage);
  }
}

export type ActionPrompt = {
  body: string;
  references?: PromptReference[];
  app?: AgentOptionalAppId;
  ownAgentId?: string;
};

type PromptAgent = Pick<
  AgentConfiguration,
  "kind" | "id" | "isDefault" | "enabled" | "disabledApps"
>;

export function resolvePromptAgent(
  agents: readonly (PromptAgent | { kind: "external" })[],
  prompt: ActionPrompt,
) {
  const { ownAgentId } = prompt;
  const agent = agents.find(
    (agent): agent is PromptAgent =>
      agent.kind === "harness" &&
      (ownAgentId === undefined ? agent.isDefault : agent.id === ownAgentId),
  );
  if (!agent && ownAgentId !== undefined) throw new ActionPromptError("This agent is unavailable.");
  if (!agent) throw new ActionPromptError("Choose a default agent in Agents first.");
  const target = ownAgentId === undefined ? "your default agent" : "this agent";
  if (!agent.enabled) throw new ActionPromptError(`Turn on ${target} first.`);
  if (prompt.app && agent.disabledApps.includes(prompt.app))
    throw new ActionPromptError(`Enable ${prompt.app} for ${target} first.`);
  return agent;
}

export function appendActionPrompt(
  previous: string,
  previousReferences: PromptReference[],
  prompt: ActionPrompt,
) {
  // Names and filter values can contain tokens even inside quoted JSON.
  for (const [token] of prompt.body.matchAll(referenceTokenPattern)) {
    if (!prompt.references?.some(({ kind, id }) => referenceToken(kind, id) === token))
      throw new ActionPromptError(
        "The request contains an unexpected reference. Use this form instead.",
      );
  }
  const references = new Map(
    previousReferences.map((reference) => [`${reference.kind}:${reference.id}`, reference]),
  );
  for (const reference of prompt.references ?? [])
    references.set(`${reference.kind}:${reference.id}`, reference);
  const body = previous.trim() ? `${previous}\n\n${prompt.body}` : prompt.body;
  if (body.length > 20000)
    throw new ActionPromptError(
      "Your existing draft is too long to add this request. Send or shorten it first.",
    );
  return { body, references: [...references.values()] };
}

export function recordPrompt(
  kind: ReferenceKind,
  id: string,
  label: string,
  instruction: (token: string) => string,
  app?: AgentOptionalAppId,
): ActionPrompt {
  return {
    body: instruction(referenceToken(kind, id)),
    references: [{ kind, id, label }],
    app,
  };
}
