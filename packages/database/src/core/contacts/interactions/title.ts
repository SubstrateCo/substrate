/** An interaction's label: the first line of its summary, cut to 200 characters. */
export function interactionTitle(summary: string) {
  const line = summary.trim().split("\n", 1)[0]!.trim();
  return Array.from(line).slice(0, 200).join("");
}
