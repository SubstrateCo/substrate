import { positiveInteger } from "../options.ts";
import { pickTargets } from "../targets.ts";
import { runExperiment } from "./controller.ts";
import { trialGrade } from "./grade.ts";
import { type ExperimentConfig } from "./plan.ts";
import { sourceFingerprint } from "./source.ts";
import { ExperimentStore } from "./store.ts";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

const root = resolve(import.meta.dirname, "../../../..");
const help = {
  commands: [
    "guidance",
    "models",
    "size",
    "plan --label NAME [selection and configuration]",
    "run --label NAME [selection and configuration]",
    "resume NAME",
    "list",
    "status NAME [--trials] [--artifacts]",
    "trace NAME [--trial ID | --scenario ID | --model NAME] [--raw]",
    "results NAME [--trial ID | --scenario ID | --model NAME] [--raw] [--artifacts]",
    "compare BASELINE CANDIDATE [--scenario ID] [--model NAME]",
  ],
  options: {
    selection:
      "--kind tools|evolution --suite NAME --scenarios IDS --areas NAMES --core --careers IDS",
    configuration:
      "--models sonnet --harness claude|opencode|codex --repeat 1 --seed 1 --concurrency 1 --max-trials 20 --amnesia",
    store: "--store PATH (default: .runtime/evals/experiments/ledger.sqlite)",
  },
  notes: [
    "All output is JSON. Plans are durable and do not execute trials.",
    "--harness codex --models terra selects codex-terra; without --harness, terra selects OpenCode.",
    "Results, trace and compare accept --harness with --model to resolve the same target labels.",
    "Tools default to the five-scenario dev suite. Evolution defaults to its first career.",
    "Run needs a new label. Resume keeps the original source, configuration and seeds.",
    "Each invocation attempts each unfinished trial once. Infra failures can be retried by resume.",
    "Failed grades are completed results, not retryable infrastructure failures.",
    "Results are compact metrics by default. --raw includes normalized measurement records; transcripts stay in attempt artifacts.",
    "SIGINT/SIGTERM drain in-flight trials, checkpoint them, and stop claiming new work.",
  ],
};

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      label: { type: "string" },
      store: { type: "string" },
      kind: { type: "string" },
      suite: { type: "string" },
      scenarios: { type: "string" },
      areas: { type: "string" },
      core: { type: "boolean" },
      careers: { type: "string" },
      models: { type: "string" },
      harness: { type: "string" },
      repeat: { type: "string" },
      seed: { type: "string" },
      concurrency: { type: "string" },
      "max-trials": { type: "string" },
      amnesia: { type: "boolean" },
      trials: { type: "boolean" },
      artifacts: { type: "boolean" },
      raw: { type: "boolean" },
      trial: { type: "string" },
      scenario: { type: "string" },
      model: { type: "string" },
    },
  });
  const [requestedCommand, ...labels] = positionals;
  if (!requestedCommand || values.help) return help;
  if (requestedCommand === "guidance") {
    const skill = await readFile(resolve(root, ".opencode/skills/agent-evals/SKILL.md"), "utf8");
    return { guidance: skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim() };
  }
  if (requestedCommand === "models") {
    const { targets } = await import("../targets.ts");
    return targets;
  }
  if (requestedCommand === "size") {
    const { contextSize } = await import("../size.ts");
    return contextSize();
  }
  const command = z
    .enum(["plan", "run", "resume", "list", "status", "trace", "results", "compare"])
    .parse(requestedCommand);
  const configuration = [
    "suite",
    "scenarios",
    "areas",
    "core",
    "careers",
    "models",
    "harness",
    "repeat",
    "seed",
    "concurrency",
    "max-trials",
    "amnesia",
  ];
  const commandOptions = {
    plan: ["label", ...configuration],
    run: ["label", ...configuration],
    resume: ["label"],
    list: [],
    status: ["label", "trials", "artifacts"],
    results: ["label", "trial", "scenario", "model", "harness", "raw", "artifacts"],
    trace: ["label", "trial", "scenario", "model", "harness", "raw"],
    compare: ["scenario", "model", "harness"],
  };
  const allowed = new Set(["help", "json", "store", "kind", ...commandOptions[command]!]);
  for (const key of Object.keys(values))
    if (!allowed.has(key)) throw new Error(`--${key} is not supported by ${command}.`);
  const label = values.label ?? labels[0];
  if (values.label && labels.length)
    throw new Error("Use a positional label or --label, not both.");
  if (command === "list") {
    if (label) throw new Error("List does not take a label.");
  } else if (!label) throw new Error("An experiment label is required.");
  if (command === "compare" ? labels.length !== 2 : labels.length > 1)
    throw new Error(command === "compare" ? "Compare needs two labels." : "Too many labels.");
  const storePath = resolve(
    values.store ?? resolve(root, ".runtime/evals/experiments/ledger.sqlite"),
  );
  const fingerprint = () =>
    sourceFingerprint(root, [
      storePath,
      `${storePath}-wal`,
      `${storePath}-shm`,
      `${storePath}.artifacts`,
    ]);
  const store = new ExperimentStore(storePath);
  try {
    if (values.kind && values.kind !== "tools" && values.kind !== "evolution")
      throw new Error("Kind must be tools or evolution.");
    if (command === "list")
      return {
        experiments: store
          .list()
          .filter((entry) => !values.kind || entry.config.kind === values.kind),
      };
    if (
      !["plan", "run"].includes(command) &&
      values.kind &&
      store.get(label!).config.kind !== values.kind
    )
      throw new Error(`Experiment ${label} is not ${values.kind}.`);
    if (command === "status") {
      return {
        ...store.status(label!),
        trials: values.trials ? store.trials(label!) : undefined,
        attempts: values.artifacts ? store.attempts(label!) : undefined,
      };
    }
    if (command === "results" || command === "compare" || command === "trace") {
      if (values.harness && !values.model)
        throw new Error("--harness requires --model for results, trace and compare.");
      const model = values.model ? pickTargets(values.model, values.harness) : undefined;
      if (model && model.length !== 1) throw new Error("--model requires one target label.");
      const filters = {
        trial: values.trial ? positiveInteger(values.trial, "trial") : undefined,
        scenario: values.scenario,
        model: model?.[0]!.label,
      };
      if (command === "trace") {
        const attempts = store.attempts(label!).filter((attempt) => {
          return (
            (filters.trial === undefined || attempt.trial_id === filters.trial) &&
            (filters.scenario === undefined || attempt.scenario === filters.scenario) &&
            (filters.model === undefined || attempt.model === filters.model)
          );
        });
        return {
          label,
          targets: store.get(label!).targets,
          attempts,
          runs: values.raw ? store.results(label!, filters) : undefined,
        };
      }
      const runs = store.results(label!, filters);
      const { analyze, compareRuns } = await import("./analytics.ts");
      if (command === "compare")
        return {
          baseline: label,
          baselineTargets: store.get(label!).targets,
          candidate: labels[1],
          candidateTargets: store.get(labels[1]!).targets,
          comparison: compareRuns(runs, store.results(labels[1]!, filters)),
        };
      return {
        label,
        targets: store.get(label!).targets,
        filters,
        trials: runs.map(
          ({ trialId, attemptId, scenario, model, harness, modelId, seed, repeatIndex }) => ({
            trialId,
            attemptId,
            scenario,
            model,
            harness,
            modelId,
            seed,
            repeatIndex,
          }),
        ),
        metrics: analyze(runs),
        runs: values.raw ? runs : undefined,
        attempts: values.artifacts ? store.attempts(label!) : undefined,
      };
    }
    if (command === "plan" || command === "run") {
      const kind = values.kind ?? "tools";
      if (kind !== "tools" && kind !== "evolution")
        throw new Error("Kind must be tools or evolution.");
      if (kind === "tools" && values.careers) throw new Error("Careers are for evolution only.");
      if (kind === "evolution" && (values.suite || values.scenarios || values.areas || values.core))
        throw new Error("Use --careers for evolution selection.");
      let scenarioIds: string[];
      if (kind === "tools") {
        const { selectScenarios } = await import("../selection.ts");
        scenarioIds = selectScenarios(values).map((entry) => entry.id);
      } else {
        const { careers } = await import("../evolution/careers.ts");
        const wanted = values.careers?.split(",").map((id) => id.trim()) ?? [careers[0]!.id];
        for (const id of wanted)
          if (!careers.some((career) => career.id === id)) throw new Error(`Unknown career ${id}.`);
        scenarioIds = wanted;
      }
      if (values.seed !== undefined && !/^\d+$/.test(values.seed))
        throw new Error("Seed must be an unsigned 32-bit integer.");
      const config: ExperimentConfig = {
        kind,
        scenarios: scenarioIds,
        models: pickTargets(values.models ?? "sonnet", values.harness).map(
          (target) => target.label,
        ),
        repeat: positiveInteger(values.repeat ?? "1", "repeat"),
        seed: Number(values.seed ?? "1"),
        amnesia: values.amnesia ?? false,
        concurrency: positiveInteger(values.concurrency ?? "1", "concurrency"),
        maxTrials: positiveInteger(values["max-trials"] ?? "20", "max-trials"),
      };
      store.create(label!, await fingerprint(), config);
      if (command === "plan") return { ...store.status(label!), trials: store.trials(label!) };
    }
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      const { runIsolatedTrial, cleanupInterruptedTrial } = await import("../../docker/run.ts");
      const status = await runExperiment({
        store,
        label: label!,
        fingerprint: await fingerprint(),
        currentFingerprint: fingerprint,
        outputRoot: `${storePath}.artifacts`,
        worker: async (trial) => trialGrade.parse(await runIsolatedTrial(trial)),
        cleanupInterruptedTrial,
        signal: abort.signal,
      });
      if (status.counts.infra_failed || status.counts.pending || status.counts.running)
        process.exitCode = 2;
      else if (status.failedGrades) process.exitCode = 1;
      return { ...status, interrupted: abort.signal.aborted };
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await main()));
  } catch (error) {
    console.error(
      JSON.stringify({
        error: {
          code: "EXPERIMENT_ERROR",
          message: error instanceof Error ? error.message : String(error),
        },
      }),
    );
    process.exitCode = 2;
  }
}
