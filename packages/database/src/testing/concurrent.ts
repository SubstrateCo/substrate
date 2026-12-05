/**
 * Runs `count` independent writes four at a time, one for each pooled test connection. Use it only
 * when the test does not depend on the order in which the writes commit.
 */
export async function fourAtATime<T>(count: number, write: (index: number) => Promise<T>) {
  for (let first = 0; first < count; first += 4)
    await Promise.all(
      Array.from({ length: Math.min(4, count - first) }, (_, offset) => write(first + offset)),
    );
}
