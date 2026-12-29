import { testDatabase } from "./database/connection";

/** One node of `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. */
export type PlanNode = {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  "Index Cond"?: string;
  Alias?: string;
  "Actual Rows": number;
  "Actual Loops": number;
  "Rows Removed by Filter"?: number;
  "Rows Removed by Index Recheck"?: number;
  "Rows Removed by Join Filter"?: number;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  Plans?: PlanNode[];
};

/** Runs the statement with `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` and returns its root node. */
export async function explainAnalyze(query: string, parameters: unknown[]): Promise<PlanNode> {
  // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
  const bound = parameters as never[];
  const [row] = await testDatabase.$client.unsafe(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query}`,
    bound,
  );
  return row!["QUERY PLAN"][0].Plan;
}

/** The node and every node below it, subplans included. */
export function planNodes(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(planNodes)];
}

/**
 * Rows that the chosen nodes produced or filtered out, over all their loops. PostgreSQL reports
 * per-loop averages, so the sum is rounded.
 */
export function rowsVisited(root: PlanNode, chosen: (node: PlanNode) => boolean = () => true) {
  return Math.round(
    planNodes(root)
      .filter(chosen)
      .reduce(
        (sum, node) =>
          sum +
          (node["Actual Rows"] +
            (node["Rows Removed by Filter"] ?? 0) +
            (node["Rows Removed by Index Recheck"] ?? 0) +
            (node["Rows Removed by Join Filter"] ?? 0)) *
            node["Actual Loops"],
        0,
      ),
  );
}
