import { z } from "zod";

export const routineApprovalSearch = z.object({
  workspaceId: z.string().min(1),
  agentId: z.uuid(),
  settings: z.literal("routines"),
  routineId: z.uuid(),
  routineRevision: z.number().int().positive(),
});

export function routineApprovalPath(input: z.input<typeof routineApprovalSearch>) {
  const search = routineApprovalSearch.parse(input);
  return `/agents?${new URLSearchParams(
    Object.entries(search).map(([key, value]): [string, string] => [key, String(value)]),
  ).toString()}`;
}

/** Only recognize local routine approval destinations, never external URLs. */
export function parseRoutineApprovalPath(href: string | undefined) {
  if (!href?.startsWith("/agents?")) return null;
  const url = new URL(href, "https://workspace.invalid");
  const values = Object.fromEntries(url.searchParams);
  const parsed = routineApprovalSearch.safeParse({
    ...values,
    routineRevision: Number(values.routineRevision),
  });
  return parsed.success ? parsed.data : null;
}
