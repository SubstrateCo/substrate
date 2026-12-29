import { z } from "zod";

const runSchema = z.object({ record: z.object({ turns: z.array(z.unknown()) }) });
const turnSchema = z.object({
  nativeItems: z.array(z.unknown()).optional().catch(undefined),
  nativeUpdates: z.array(z.unknown()).optional().catch(undefined),
});
const statusSchema = z.enum([
  "pending",
  "in_progress",
  "paused",
  "completed",
  "failed",
  "cancelled",
]);
const itemSchema = z.object({
  itemId: z.string().min(1),
  type: z.string().optional(),
  itemType: z.string().optional(),
  title: z.string().optional(),
  status: statusSchema.optional().catch(undefined),
});
const skillItemTypes = new Set(["tool", "other", "read"]);

function labelledSkill(type: string | undefined, title: string | undefined) {
  if (!skillItemTypes.has(type ?? "") || !title || title.length >= 120) return undefined;
  // The harness truncates labels at 120 characters and hides skill paths in read labels.
  const match = /^Use skill · ([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99})$/.exec(title);
  return match?.[0] === title ? match[1] : undefined;
}

// Persisted eval turns are untrusted; this extractor is their parsing boundary.
export function skillInvocations(
  // oxlint-disable-next-line deslop/no-unknown-parameters
  turn: unknown,
): { itemId: string; skill: string; status?: string }[] {
  const parsed = turnSchema.safeParse(turn);
  if (!parsed.success) return [];
  const items = new Map<
    string,
    { skill?: string; type?: string; status?: z.infer<typeof statusSchema> }
  >();
  for (const value of [...(parsed.data.nativeItems ?? []), ...(parsed.data.nativeUpdates ?? [])]) {
    const parsedItem = itemSchema.safeParse(value);
    if (!parsedItem.success) continue;
    const item = parsedItem.data;
    const previous = items.get(item.itemId);
    const type = item.itemType ?? item.type ?? previous?.type;
    items.set(item.itemId, {
      skill: labelledSkill(type, item.title) ?? previous?.skill,
      type,
      status: item.status ?? previous?.status,
    });
  }
  return [...items].flatMap(([itemId, item]) =>
    item.skill ? [{ itemId, skill: item.skill, status: item.status }] : [],
  );
}

/** Counts labelled native invocations, not installed skills or proof of reading their contents. */
export function skillUsage(runs: unknown[]) {
  const coverage = {
    runs: runs.length,
    runsWithTurns: 0,
    turns: 0,
    turnsWithNativeItems: 0,
    turnsWithNativeUpdates: 0,
    turnsWithEvidence: 0,
  };
  const skills = new Map<
    string,
    { skill: string; observed: number; completed: number; failed: number }
  >();
  for (const value of runs) {
    const parsed = runSchema.safeParse(value);
    if (!parsed.success) continue;
    coverage.runsWithTurns++;
    for (const value of parsed.data.record.turns) {
      const parsedTurn = turnSchema.safeParse(value);
      if (!parsedTurn.success) continue;
      coverage.turns++;
      const turn = parsedTurn.data;
      if (turn.nativeItems) coverage.turnsWithNativeItems++;
      if (turn.nativeUpdates) coverage.turnsWithNativeUpdates++;
      const invocations = skillInvocations(turn);
      for (const item of invocations) {
        const counts = skills.get(item.skill) ?? {
          skill: item.skill,
          observed: 0,
          completed: 0,
          failed: 0,
        };
        counts.observed++;
        if (item.status === "completed") counts.completed++;
        if (item.status === "failed") counts.failed++;
        skills.set(item.skill, counts);
      }
      if (invocations.length) coverage.turnsWithEvidence++;
    }
  }
  return {
    status: skills.size ? ("observed" as const) : ("unknown" as const),
    coverage,
    skills: [...skills.values()].sort((a, b) => a.skill.localeCompare(b.skill)),
  };
}
