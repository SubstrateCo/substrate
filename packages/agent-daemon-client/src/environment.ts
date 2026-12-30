/** Pass system paths and proxy settings, never the app's secrets or Node startup flags. */
export function agentEnvironment() {
  const keys = [
    "PATH",
    "Path",
    "PATHEXT",
    "SHELL",
    "OS",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "HOME",
    "USER",
    "LOGNAME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
  ];
  return Object.fromEntries(
    keys.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : [])),
  );
}
