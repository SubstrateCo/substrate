import { $ } from "bun";

// Find short, top-level functions below jscpd's five-line threshold.
const files =
  await $`git ls-files -z --cached --others --exclude-standard -- "*.ts" "*.tsx"`.text();
const copies = new Map<string, string[]>();
const declaration = /^(?:export )?(?:async )?(function|const) (\w+)(?: = (?:async )?)?(\(.*)$/;

for (const path of files.split("\0")) {
  if (!path.includes("/src/") || /\.(?:test|spec|gen|d|tear)\.tsx?$/.test(path)) continue;
  const file = Bun.file(path);
  if (!(await file.exists())) continue;
  const lines = (await file.text()).split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const match = declaration.exec(line);
    if (!match?.[3]) continue;
    const [, kind, name] = match;
    const signature = match[3];
    if (kind === "const" && !signature.includes(" => ")) continue;
    let code = signature;
    if (code.endsWith("{")) {
      const body = lines.slice(index + 1, index + 4);
      const end = body.findIndex((part) => part === "}" || part === "};");
      if (end < 0) continue;
      code += "\n" + body.slice(0, end).join("\n");
    } else if (!code.endsWith(";")) continue;
    const locations = copies.get(code) ?? [];
    locations.push(`${path}:${index + 1} ${name}`);
    copies.set(code, locations);
  }
}

for (const locations of copies.values()) {
  if (locations.length > 1) console.log(locations.join("\n") + "\n");
}
