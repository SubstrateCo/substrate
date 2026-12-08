/** The leading labels that fit on one line, with room for the overflow control when needed. */
export function fittingLabels(
  widths: readonly number[],
  available: number,
  gap: number,
  moreWidth: number,
) {
  const total =
    widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * gap;
  if (total <= available) return widths.length;
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count ? gap : 0) + width;
    if (next + gap + moreWidth > available) break;
    used = next;
    count++;
  }
  return count;
}
