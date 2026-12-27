export interface ServiceConfiguration {
  executable: string;
  dataDir: string;
  apiUrl?: string;
  localBootstrapFile?: string;
}
const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
const args = (config: ServiceConfiguration) => [
  "serve",
  "--data-dir",
  config.dataDir,
  ...(config.apiUrl ? ["--api-url", config.apiUrl] : []),
  ...(config.localBootstrapFile ? ["--local-bootstrap-file", config.localBootstrapFile] : []),
];
const systemdQuote = (value: string) =>
  '"' +
  value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("%", "%%")
    .replaceAll("$", () => "$$")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r") +
  '"';
export function launchdTemplate(config: ServiceConfiguration) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>com.substrate.agent-device</string><key>ProgramArguments</key><array>${[config.executable, ...args(config)].map((arg) => `<string>${xml(arg)}</string>`).join("")}</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer></dict></plist>\n`;
}
export function systemdTemplate(config: ServiceConfiguration) {
  return `[Unit]\nDescription=Substrate Agent Device\nAfter=network-online.target\n\n[Service]\nType=simple\nExecStart=${[config.executable, ...args(config)].map(systemdQuote).join(" ")}\nRestart=on-failure\nRestartSec=10\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`;
}
/** Windows CommandLineToArgvW escaping, with no shell involved. */
export const windowsArgument = (arg: string) =>
  '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, "$1$1") + '"';
export function windowsTaskTemplate(config: ServiceConfiguration) {
  return `<?xml version="1.0" encoding="UTF-16"?><Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers><Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure></Settings><Actions Context="Author"><Exec><Command>${xml(config.executable)}</Command><Arguments>${xml(args(config).map(windowsArgument).join(" "))}</Arguments></Exec></Actions></Task>`;
}
