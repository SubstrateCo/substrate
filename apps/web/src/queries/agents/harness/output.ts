export const harnessPollMs = 500;

export function appendHarnessOutput(previous: string | undefined, chunk: string) {
  return ((previous ?? "") + chunk).slice(-200_000);
}
