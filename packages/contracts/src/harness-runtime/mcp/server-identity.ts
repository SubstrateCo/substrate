/**
 * The most UTF-16 units one user-entered name takes in a server's identity text. Fixed, so that
 * the identity sentence has a known maximum length whatever the names are.
 */
export const serverIdentityNameLimit = 40;

/**
 * A user-entered name, made safe to show inside double quotes in prose: one line, no control or
 * format characters, no double quotes that could close the quotes around it, and at most `limit`
 * UTF-16 units, cut with an ellipsis. Names are data, never instructions.
 */
export function identityName(value: string, limit = serverIdentityNameLimit): string {
  const line =
    value
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
      .replace(/["“”„‟«»]/g, "'")
      .replace(/\s+/g, " ")
      .trim() || "unnamed";
  if (line.length <= limit) return line;
  let cut = "";
  // Code points, so that a cut never splits a surrogate pair.
  for (const point of line) {
    if (cut.length + point.length > limit - 1) break;
    cut += point;
  }
  return `${cut.trimEnd()}…`;
}
