import { createHash } from "node:crypto";

// Helpers can be imported across domains. Only spec files are private to a group;
// Turbo includes every other input (including the backend) in the shared hash.
export function groupKeys(shared: string, inputs: Record<string, string>) {
  const groups = new Map<string, string[]>();
  for (const path of Object.keys(inputs).sort()) {
    if (!path.endsWith(".spec.ts")) continue;
    const group = /^e2e\/([a-z0-9-]+)\//.exec(path)?.[1];
    if (!group) return new Map<string, string>();
    const files = groups.get(group) ?? [];
    files.push(path, inputs[path]!);
    groups.set(group, files);
  }
  const keys = new Map<string, string>();
  for (const [group, files] of groups)
    keys.set(
      group,
      createHash("sha256")
        .update(JSON.stringify([shared, files]))
        .digest("hex"),
    );
  return keys;
}
