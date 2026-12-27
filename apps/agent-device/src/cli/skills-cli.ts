let bundledCli: (() => Promise<void>) | undefined;

/** The compiled entry binds the bundled skills package without a runtime package lookup. */
export function configureSkillsCli(run: () => Promise<void>) {
  bundledCli = run;
}

export async function runSkillsCli(index: number) {
  if (!bundledCli) throw new Error("Bundled skills CLI is unavailable.");
  process.argv = [process.execPath, "skills", ...process.argv.slice(index + 1)];
  await bundledCli();
}
