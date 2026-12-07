export function timelineFromPages<T extends { id: string }>(pages: readonly (readonly T[])[]) {
  const seen = new Set<string>();
  const ordered: T[] = [];
  for (const page of [...pages].reverse())
    for (const message of page) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      ordered.push(message);
    }
  return ordered;
}
