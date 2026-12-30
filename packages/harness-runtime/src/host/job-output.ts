/** Keep the absolute cursor even when old terminal output falls out of the window. */
export function createJobOutput(limit: number, initial = "") {
  let output = initial;
  let cursor = initial.length;
  return {
    append: (text: string) => {
      cursor += text.length;
      output = (output + text).slice(-limit);
    },
    snapshot: () => ({ output, cursor }),
  };
}
