import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";

/** One transaction and one receipt cover every existing domain command in the batch. */
export async function messagingBatch<T, R extends object>(
  ctx: RepositoryContext,
  items: readonly T[],
  batch: boolean,
  work: (tx: RepositoryContext, item: T) => Promise<R>,
  key?: (item: T) => string,
): Promise<R & { results?: R[] }> {
  if (!items.length) throw new ValidationError("Supply at least one item.");
  if (key && new Set(items.map(key)).size !== items.length)
    throw new ValidationError("Supply each target only once in the batch. Nothing was changed.");
  return ctx.transaction(async (tx) => {
    const results: R[] = [];
    for (const item of items) results.push(await work(tx, item));
    return batch ? { ...results[0]!, results } : results[0]!;
  });
}
