import type { HarnessKind, HarnessModel } from "@substrate/contracts/harness-runtime";

export type ModelChoice = HarnessModel & { saved?: boolean };

/** The models a picker lists, and the one the agent has saved, if any. */
export interface ModelChoices {
  choices: ModelChoice[];
  saved: ModelChoice | undefined;
}

/** The catalog's models, plus the saved model when the catalog no longer lists it. */
export function withSavedModel(models: HarnessModel[], model: string | undefined): ModelChoices {
  const saved = models.find((choice) => choice.id === model);
  if (saved || !model) return { choices: models, saved };
  const fallback: ModelChoice = { id: model, name: model, saved: true };
  return { choices: [...models, fallback], saved: fallback };
}

/** OpenCode names a model as provider/model; the other harnesses take any ID. */
export function customModelAllowed(harness: HarnessKind, query: string) {
  return query.length > 0 && (harness !== "opencode" || /^[^/\s]+\/\S+$/.test(query));
}
