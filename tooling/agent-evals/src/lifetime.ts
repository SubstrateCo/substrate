/** A failed worker must not release resources still in use by its siblings. */
export async function settleWorkers(workers: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(workers);
  const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  if (errors.length) throw new AggregateError(errors, "Evaluation workers failed");
}
