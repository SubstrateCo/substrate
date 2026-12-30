import type { QuotaSnapshot } from "@substrate/contracts/harness-runtime";

import type { AcpLaunch } from "../../acp/api.ts";
import { nativeCall } from "../../native.ts";
import { overrideEnvironment } from "../../process/process.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

const reset = z
  .number()
  .min(-8640000000000000)
  .max(8640000000000000)
  .transform((ms) => new Date(ms).toISOString());
const meter = z.object({ percent: z.number(), limited: z.boolean(), resetsAt: reset });
const response = z.object({
  data: z
    .object({
      go: z.object({ rolling: meter, weekly: meter, monthly: meter }).optional(),
      budgets: z.array(
        z.object({
          per: z.enum(["model", "set"]),
          coverage: z.enum(["all", "models"]),
          shared: z.boolean(),
          scope: z.enum(["each", "combined"]),
          limit: z.number(),
          spent: z.number(),
          resetsAt: reset,
          models: z.array(z.object({ name: z.string().max(500), spent: z.number().optional() })),
        }),
      ),
    })
    .nullable(),
});

const percent = (value: number) => Math.max(0, Math.min(value, 100));

export function parseOpenCodeQuota(stdout: string): QuotaSnapshot | null {
  let data;
  try {
    data = response.parse(JSON.parse(stdout)).data;
  } catch {
    return null;
  }
  if (!data) return null;
  const pools: QuotaSnapshot["pools"] = [];
  const { go, budgets } = data;
  if (go) {
    const windows = [
      ["rolling", "Five-hour"],
      ["weekly", "Weekly"],
      ["monthly", "Monthly"],
    ] as const;
    pools.push({
      poolId: "go",
      label: "OpenCode Go",
      meters: windows.map(([key, label]) => ({
        meterId: key,
        label,
        usedPercent: go[key].limited ? 100 : percent(go[key].percent),
        resetsAt: go[key].resetsAt,
      })),
    });
  }
  for (const [index, budget] of budgets.entries()) {
    const { models, limit, resetsAt, per, coverage } = budget;
    const scope = budget.shared || budget.scope === "combined" ? "Shared" : "Individual";
    const covered =
      coverage === "all"
        ? "all spend"
        : models.map((model) => model.name).join(", ") || "selected models";
    const individual =
      per === "model" &&
      coverage === "models" &&
      models.length > 0 &&
      models.every((model) => model.spent !== undefined);
    const entries = individual
      ? models
      : [{ name: per === "model" ? `Most used model (${covered})` : covered, spent: budget.spent }];
    pools.push({
      poolId: `budget-${index}`,
      label: `${scope} Console budget`,
      meters: entries.map(({ name, spent }, i) => ({
        meterId: `spend-${i}`,
        label: name.slice(0, 1000),
        resetsAt,
        usedPercent: limit <= 0 ? 100 : percent(((spent ?? budget.spent) / limit) * 100),
      })),
    });
  }
  return pools.length ? { pools } : null;
}

const exec = promisify(execFile);
export function readOpenCodeQuota(launch: AcpLaunch, cwd: string) {
  return nativeCall(async (signal) => {
    const child = exec(launch.command, ["api", "get", "/api/experimental/usage/limits"], {
      cwd,
      signal,
      env: overrideEnvironment(process.env, launch.env),
      timeout: 15000,
      windowsHide: true,
    });
    child.child.stdin?.end();
    return parseOpenCodeQuota((await child).stdout);
  });
}
