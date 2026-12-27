import { runLabel } from "../options.ts";

export interface ExperimentConfig {
  kind: "tools" | "evolution";
  scenarios: string[];
  models: string[];
  repeat: number;
  seed: number;
  amnesia: boolean;
  concurrency: number;
  maxTrials: number;
}

export interface TrialSpec {
  scenario: string;
  model: string;
  repeatIndex: number;
  seed: number;
}

export function planTrials(config: ExperimentConfig): TrialSpec[] {
  for (const name of ["repeat", "concurrency", "maxTrials"] as const) {
    if (!Number.isSafeInteger(config[name]) || config[name] < 1)
      throw new Error(`${name} must be a positive integer.`);
  }
  if (config.concurrency > 16) throw new Error("Concurrency cannot exceed 16.");
  if (!Number.isSafeInteger(config.seed) || config.seed < 0 || config.seed >= 2 ** 32)
    throw new Error("Seeds must fit in an unsigned 32-bit integer.");
  for (const entries of [config.scenarios, config.models]) {
    if (!entries.length || entries.some((entry) => !entry.trim()))
      throw new Error("Choose at least one scenario and model.");
    if (new Set(entries).size !== entries.length) throw new Error("Duplicate scenario or model.");
  }
  if (config.kind === "tools" && config.amnesia) throw new Error("Amnesia is for evolution only.");
  const count = config.scenarios.length * config.models.length * config.repeat;
  if (count > config.maxTrials)
    throw new Error(`Plan has ${count} trials; --max-trials allows ${config.maxTrials}.`);
  return config.scenarios.flatMap((scenario) =>
    config.models.flatMap((model) =>
      Array.from({ length: config.repeat }, (_, repeatIndex) => ({
        scenario,
        model,
        repeatIndex,
        seed: config.seed,
      })),
    ),
  );
}

export function experimentLabel(value: string) {
  return runLabel(value);
}
