import { cp, mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from "node:path";
import { z } from "zod";

const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).default({}),
  optionalDependencies: z.record(z.string(), z.string()).default({}),
  peerDependencies: z.record(z.string(), z.string()).default({}),
  peerDependenciesMeta: z
    .record(z.string(), z.object({ optional: z.boolean().optional() }))
    .default({}),
});
const packageName = z
  .string()
  .regex(/^(?:@[a-zA-Z0-9][a-zA-Z0-9._-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
const missingFile = z.object({ code: z.literal("ENOENT") });
const manifestIdentitySchema = z.object({ name: z.string().optional() });

async function readManifest(directory: string) {
  return manifestSchema.parse(JSON.parse(await readFile(join(directory, "package.json"), "utf8")));
}

async function packageDirectoryName(directory: string) {
  return manifestIdentitySchema.parse(
    JSON.parse(await readFile(join(directory, "package.json"), "utf8")),
  ).name;
}

/** Resolve package metadata even when its exports map hides package.json or all entries. */
async function installedPackage(name: string, fromDirectory: string): Promise<string | undefined> {
  packageName.parse(name);
  const require = createRequire(join(fromDirectory, "package.json"));
  let entry: string | undefined;
  try {
    entry = require.resolve(`${name}/package.json`);
  } catch {
    try {
      entry = require.resolve(name);
    } catch {}
  }
  if (entry) {
    for (let directory = dirname(await realpath(entry)); ;) {
      try {
        if ((await packageDirectoryName(directory)) === name) return directory;
      } catch (error) {
        if (!missingFile.safeParse(error).success) throw error;
      }
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }
  for (const searchPath of require.resolve.paths(name) ?? []) {
    const directory = join(searchPath, name);
    try {
      if ((await packageDirectoryName(directory)) === name) return await realpath(directory);
    } catch (error) {
      if (!missingFile.safeParse(error).success) throw error;
    }
  }
  return undefined;
}

export async function stageInstalledPackages(options: {
  names: readonly string[];
  fromDirectory: string;
  nodeModulesDirectory: string;
  exclude?: readonly string[];
}) {
  const top = options.nodeModulesDirectory;
  const excluded = new Set(options.exclude);
  const visible = new Map<string, Map<string, string>>();
  function reserve(directories: readonly string[], name: string, source: string) {
    for (const directory of directories) {
      const names = visible.get(directory) ?? new Map<string, string>();
      names.set(name, source);
      visible.set(directory, names);
    }
  }
  async function stage(
    name: string,
    from: string,
    chain: readonly string[],
    ancestors: ReadonlySet<string>,
    optional: boolean,
  ) {
    if (excluded.has(name)) return;
    const source = await installedPackage(name, from);
    if (!source) {
      if (optional) return;
      throw new Error(
        `Required harness dependency is not installed: ${name} (required by ${from}).`,
      );
    }
    if (ancestors.has(source)) return;
    const found = chain.findIndex((directory) => visible.get(directory)?.has(name));
    const foundDirectory = chain[found];
    if (foundDirectory !== undefined && visible.get(foundDirectory)?.get(name) === source) {
      reserve(chain.slice(0, found), name, source);
      return;
    }
    const level = found === -1 ? chain.length - 1 : found - 1;
    if (level < 0) throw new Error(`Conflicting harness dependency versions: ${name}.`);
    reserve(chain.slice(0, level + 1), name, source);
    return () => install(name, source, chain.slice(level), ancestors);
  }
  async function install(
    name: string,
    source: string,
    chain: readonly string[],
    ancestors: ReadonlySet<string>,
  ) {
    const [directory] = chain;
    if (directory === undefined) throw new Error("Package staging requires a destination.");
    const destination = join(directory, name);
    const pathFromSource = relative(source, destination);
    if (
      !isAbsolute(pathFromSource) &&
      pathFromSource !== ".." &&
      !pathFromSource.startsWith(`..${sep}`)
    )
      throw new Error("Package staging destination must be outside its source package.");
    const manifest = await readManifest(source);
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, {
      recursive: true,
      dereference: true,
      filter: (path) => basename(path) !== "node_modules",
    });
    if (excluded.size > 0) {
      const path = join(destination, "package.json");
      const stagedManifest = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(await readFile(path, "utf8")));
      let changed = false;
      // Keep the staged graph self-contained. A dangling dependency makes electron-builder
      // fall back to the workspace graph, bringing the deliberately excluded CLIs back.
      for (const field of [
        "dependencies",
        "optionalDependencies",
        "peerDependencies",
        "peerDependenciesMeta",
      ] as const) {
        const entries = Object.entries(manifest[field]);
        const included = entries.filter(([name]) => !excluded.has(name));
        if (included.length !== entries.length) {
          stagedManifest[field] = Object.fromEntries(included);
          changed = true;
        }
      }
      if (changed) await writeFile(path, JSON.stringify(stagedManifest, null, 2) + "\n");
    }
    const lineage = new Set([...ancestors, source]);
    const dependencies = new Map<string, boolean>();
    for (const dependency of Object.keys(manifest.dependencies))
      dependencies.set(dependency, false);
    for (const dependency of Object.keys(manifest.peerDependencies))
      dependencies.set(
        dependency,
        dependencies.get(dependency) ??
          manifest.peerDependenciesMeta[dependency]?.optional === true,
      );
    for (const dependency of Object.keys(manifest.optionalDependencies))
      dependencies.set(dependency, true);
    const pending: (() => Promise<string>)[] = [];
    for (const [dependency, isOptional] of dependencies) {
      const copy = await stage(
        dependency,
        source,
        [join(destination, "node_modules"), ...chain],
        lineage,
        isOptional,
      );
      if (copy) pending.push(copy);
    }
    for (const copy of pending) await copy();
    return manifest.version;
  }
  const roots = new Map<string, string>();
  for (const name of new Set(options.names)) {
    if (excluded.has(name))
      throw new Error(`Harness package is both staged and excluded: ${name}.`);
    const source = await installedPackage(name, options.fromDirectory);
    if (!source)
      throw new Error(
        `Required harness dependency is not installed: ${name} (required by ${options.fromDirectory}).`,
      );
    roots.set(name, source);
    reserve([top], name, source);
  }
  const versions: Record<string, string> = {};
  for (const [name, source] of roots)
    versions[name] = await install(name, source, [top], new Set());
  return versions;
}

const launchManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  license: z.string().optional(),
  type: z.string().optional(),
  bin: z.union([
    z.string().transform((value) => ({ kind: "single" as const, value, scripts: [value] })),
    z.record(z.string(), z.string()).transform((value) => ({
      kind: "named" as const,
      value,
      scripts: Object.values(value),
    })),
  ]),
});
const licenseFile = /^(licen[cs]e|notice|copying|thirdpartynotice)/i;

async function licenseFiles(directory: string) {
  return (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && licenseFile.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export async function compileProgram(entry: string, outfile: string) {
  if (!Bun.semver.satisfies(Bun.version, ">=1.5.0"))
    throw new Error("The agent stack requires Bun 1.5 or newer to compile.");
  await mkdir(dirname(outfile), { recursive: true });
  const child = Bun.spawn(
    [
      process.execPath,
      "compile",
      entry,
      "--outfile",
      outfile,
      "--define",
      'process.env.SUBSTRATE_AGENT_BUILD="compiled"',
    ],
    { stdout: "inherit", stderr: "inherit" },
  );
  if ((await child.exited) !== 0) throw new Error(`AOT compilation failed: ${entry}.`);
}

function compiledLaunchPath(path: string) {
  return path.replace(/\.(mjs|js)$/, process.platform === "win32" ? ".exe" : "");
}

/**
 * Compile each staged package's launcher with its dependencies, beside its license files and a
 * manifest with no runtime package dependencies.
 */
export async function compileLaunchPackage(source: string, destination: string) {
  const manifest = launchManifestSchema.parse(
    JSON.parse(await readFile(join(source, "package.json"), "utf8")),
  );
  const scripts = new Set(manifest.bin.scripts);
  for (const script of scripts) {
    const path = normalize(script);
    if (!(path.endsWith(".mjs") || path.endsWith(".js")))
      throw new Error(`Launch script must be JavaScript: ${manifest.name} ${script}.`);
    const output = join(destination, compiledLaunchPath(path));
    if (!confined(destination, output)) throw new Error(`Unsafe launch script: ${script}.`);
    await compileProgram(join(source, path), output);
  }
  for (const name of await licenseFiles(source))
    await cp(join(source, name), join(destination, name));
  const { name, version, license, type } = manifest;
  const bin =
    manifest.bin.kind === "single"
      ? compiledLaunchPath(manifest.bin.value)
      : Object.fromEntries(
          Object.entries(manifest.bin.value).map(([key, path]) => [key, compiledLaunchPath(path)]),
        );
  await writeFile(
    join(destination, "package.json"),
    JSON.stringify({ name, version, license, type, bin }, null, 2) + "\n",
  );
  return version;
}

function confined(root: string, path: string) {
  const from = relative(root, path);
  return from !== "" && !isAbsolute(from) && from !== ".." && !from.startsWith(`..${sep}`);
}

/** License texts of every package under a staged node_modules, for the code bundles inline. */
export async function thirdPartyNotices(
  nodeModulesDirectory: string,
  inspect: (path: string) => Promise<{ isDirectory(): boolean }> = stat,
) {
  const notices = new Map<string, string>();
  async function visit(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = join(directory, entry.name);
      if (entry.name.startsWith("@")) {
        await visit(path);
        continue;
      }
      const manifest = launchManifestSchema
        .pick({ name: true, version: true, license: true })
        .parse(JSON.parse(await readFile(join(path, "package.json"), "utf8")));
      const id = `${manifest.name}@${manifest.version}`;
      if (!notices.has(id)) {
        const texts = await Promise.all(
          (await licenseFiles(path)).map((name) => readFile(join(path, name), "utf8")),
        );
        const heading = manifest.license ? `${id} (${manifest.license})` : id;
        notices.set(id, [heading, ...texts.map((text) => text.trim())].join("\n\n"));
      }
      const nested = join(path, "node_modules");
      if (
        await inspect(nested).then(
          (info) => info.isDirectory(),
          (error) => {
            if (missingFile.safeParse(error).success) return false;
            throw error;
          },
        )
      )
        await visit(nested);
    }
  }
  await visit(nodeModulesDirectory);
  return [...notices.keys()]
    .sort()
    .map((id) => notices.get(id))
    .join(`\n\n${"-".repeat(80)}\n\n`)
    .concat("\n");
}
