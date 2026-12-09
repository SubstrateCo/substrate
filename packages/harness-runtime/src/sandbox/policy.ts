import type { ContainerRequest } from "@microsoft/mxc-sdk/v1";
import { dirname, parse, relative, isAbsolute, sep } from "node:path";

export interface SandboxLaunch {
  command: string;
  args: string[];
  cwd: string;
  stateDirectory: string;
  writablePaths: string[];
  readonlyPaths: string[];
  environment: Record<string, string>;
}

function quote(value: string, windows: boolean) {
  if (value.includes("\0")) throw new Error("Sandbox arguments cannot contain NUL.");
  return windows
    ? `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`
    : `'${value.replaceAll("'", "'\\''")}'`;
}

export function containsPath(root: string, path: string) {
  const rel = relative(root, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

/** Windows tools need ancestor metadata, not content access to those ancestors. */
function ancestors(path: string) {
  const result: string[] = [];
  for (let current = dirname(path); ; current = dirname(current)) {
    result.push(current);
    if (dirname(current) === current) return result;
  }
}

export function sandboxRequest(
  launch: SandboxLaunch,
  platform: NodeJS.Platform = process.platform,
): ContainerRequest {
  const windows = platform === "win32";
  const writable = [...new Set(launch.writablePaths)];
  const readonly = [...new Set(launch.readonlyPaths)].filter(
    (path) => !writable.some((root) => containsPath(root, path)),
  );
  for (const path of [...writable, ...readonly]) {
    if (!isAbsolute(path) || path === parse(path).root)
      throw new Error("Sandbox grants must name an absolute non-root path.");
  }
  const enumerate = [...new Set([...writable, ...readonly].flatMap(ancestors))].filter(
    (path) => ![...writable, ...readonly].some((root) => containsPath(root, path)),
  );
  return {
    command: [launch.command, ...launch.args].map((arg) => quote(arg, windows)).join(" "),
    workingDirectory: launch.cwd,
    containment: windows
      ? { type: "processcontainer", config: { filesystem: { enumeratePaths: enumerate } } }
      : { type: "process" },
    filesystem: { readwritePaths: writable, readonlyPaths: readonly },
    environment: launch.environment,
    // Local isolation, not a network permission manager. MCP uses host loopback.
    network: {
      egress: { default: "allow" },
      ingress: { default: "allow", hostLoopback: "allow" },
    },
    // Node loads user32 on Windows even without windows. Keep clipboard/input denied.
    ui: { disable: !windows, clipboard: "none", allowInputInjection: false },
  };
}

const hostKeys = [
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "PATH",
  "LANG",
  "LC_ALL",
  "TZ",
  "TERM",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
];

/** Replace the worker environment; never inherit its app/session credentials wholesale. */
export function sandboxEnvironment(host: NodeJS.ProcessEnv, extra: Record<string, string>) {
  const environment: Record<string, string> = {};
  for (const key of hostKeys) {
    const value = host[key];
    if (value !== undefined) environment[key] = value;
  }
  return { ...environment, ...extra };
}
