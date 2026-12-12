import { harnessIdSchema } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "./errors.ts";
import { nativeCall, runLifecycle } from "./native.ts";
import { Effect } from "effect";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export async function readOptional(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

export function safeId(value: string): string {
  if (
    !harnessIdSchema.safeParse(value).success ||
    /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(value)
  ) {
    throw new HarnessError("invalid-id", "IDs must be safe, non-reserved path segments.");
  }
  return value;
}

export const managedPath = Effect.fnUntraced(function* (
  root: string,
  path: string,
  directory = false,
  createParents = false,
) {
  const canonicalRoot = yield* nativeCall(() => realpath(root));
  const target = resolve(canonicalRoot, path);
  const rel = relative(canonicalRoot, target);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    return yield* Effect.fail(
      new HarnessError("unsafe-path", "Path is outside its account boundary."),
    );
  }
  let current = canonicalRoot;
  const parts = rel.split(sep).filter(Boolean);
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    const stat = yield* nativeCall(() =>
      lstat(current).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      }),
    );
    if (stat?.isSymbolicLink())
      return yield* Effect.fail(
        new HarnessError("unsafe-path", "Managed paths cannot contain symlinks or junctions."),
      );
    if (!stat && (directory || (createParents && index < parts.length - 1))) {
      const createdHere = yield* nativeCall(() =>
        mkdir(current).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error;
            return false;
          },
        ),
      );
      if (!createdHere) {
        const created = yield* nativeCall(() => lstat(current));
        if (created.isSymbolicLink() || !created.isDirectory())
          return yield* Effect.fail(
            new HarnessError(
              "unsafe-path",
              "Managed paths must be directories, not symlinks or junctions.",
            ),
          );
      }
    }
  }
  return target;
});

export function safePath(...args: Parameters<typeof managedPath>) {
  return runLifecycle(managedPath(...args));
}

function within(root: string, path: string) {
  const rel = relative(root, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

/**
 * A folder the user chose for an agent's sessions to work in, as its canonical path. It must be
 * an existing directory apart from the account's managed folders: neither inside them nor
 * containing them, so a session never reaches other agents' files.
 */
export const resolveWorkspaceDirectory = Effect.fnUntraced(function* (
  accountDirectory: string,
  path: string,
) {
  if (!isAbsolute(path))
    return yield* Effect.fail(
      new HarnessError("invalid-workspace", "The working folder must be an absolute path."),
    );
  const canonical = yield* nativeCall(() => realpath(path).catch(() => undefined));
  const stat = canonical === undefined ? undefined : yield* nativeCall(() => lstat(canonical));
  if (canonical === undefined || !stat?.isDirectory())
    return yield* Effect.fail(
      new HarnessError("invalid-workspace", "The working folder does not exist."),
    );
  yield* nativeCall(() => mkdir(accountDirectory, { recursive: true }));
  const account = yield* nativeCall(() => realpath(accountDirectory));
  if (within(account, canonical) || within(canonical, account))
    return yield* Effect.fail(
      new HarnessError("invalid-workspace", "The working folder overlaps Substrate's folders."),
    );
  return canonical;
});

export const resolveOrganizationDirectory = Effect.fnUntraced(function* (
  accountDirectory: string,
  organizationId: string,
) {
  yield* nativeCall(() => mkdir(accountDirectory, { recursive: true }));
  return yield* managedPath(accountDirectory, join("orgs", safeId(organizationId)), true);
});

export const resolveAgentDirectory = Effect.fnUntraced(function* (
  accountDirectory: string,
  organizationId: string,
  agentId: string,
) {
  return yield* managedPath(
    yield* resolveOrganizationDirectory(accountDirectory, organizationId),
    safeId(agentId),
    true,
  );
});

export const resolveKeeperDirectory = Effect.fnUntraced(function* (
  accountDirectory: string,
  organizationId: string,
  agentId: string,
) {
  return yield* managedPath(
    yield* resolveOrganizationDirectory(accountDirectory, organizationId),
    join("_memory", safeId(agentId)),
    true,
  );
});

export function workspaceDirectory(...args: Parameters<typeof resolveWorkspaceDirectory>) {
  return runLifecycle(resolveWorkspaceDirectory(...args));
}

export function organizationDirectory(...args: Parameters<typeof resolveOrganizationDirectory>) {
  return runLifecycle(resolveOrganizationDirectory(...args));
}

export function agentDirectory(...args: Parameters<typeof resolveAgentDirectory>) {
  return runLifecycle(resolveAgentDirectory(...args));
}

export function keeperDirectory(...args: Parameters<typeof resolveKeeperDirectory>) {
  return runLifecycle(resolveKeeperDirectory(...args));
}
