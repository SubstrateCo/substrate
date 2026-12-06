/** Labels become directory names, including under the temporary tree removed after a run. */
export function runLabel(value: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value))
    throw new Error(
      "A run label must be 1–80 letters, digits, dots, underscores or hyphens, starting with a letter or digit.",
    );
  return value;
}

export function positiveInteger(value: string, name: string): number {
  const number = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number))
    throw new Error(`${name} must be a positive integer.`);
  return number;
}
