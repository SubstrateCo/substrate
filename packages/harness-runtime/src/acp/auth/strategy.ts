import type { AcpAuthMethod } from "../api.ts";

export interface AcpAuthStrategy {
  allows: (method: AcpAuthMethod) => boolean;
  unavailableMessage: string;
  terminalFailureMessage?: string;
  /** Overrides the launch environment instead of accepting method-supplied variables. */
  terminalEnvironment?(method: AcpAuthMethod): Record<string, string | undefined> | undefined;
}

export const standardAuth: AcpAuthStrategy = {
  allows: () => true,
  unavailableMessage: "The agent does not offer that sign-in.",
};

const antigravitySignInHint =
  "Run `agy acp --login` in a terminal on this desktop, then refresh Antigravity.";

// T3Code's AntigravityDriver uses `agy acp --login` because ACP authenticate can
// try to open a browser on the host instead of giving the client a link.
function isAntigravityTerminalLogin(method: AcpAuthMethod): boolean {
  return (
    method.id === "terminal-login" &&
    method.type === "terminal" &&
    method.args?.length === 1 &&
    method.args[0] === "--login"
  );
}

export const antigravityAuth: AcpAuthStrategy = {
  allows: isAntigravityTerminalLogin,
  unavailableMessage: `This Antigravity CLI does not offer that sign-in here. ${antigravitySignInHint}`,
  terminalFailureMessage: `\nAntigravity could not finish sign-in. ${antigravitySignInHint}\n`,
  // Keep the ACP profile, but remove display variables to get the link and code prompt.
  terminalEnvironment: (method) =>
    isAntigravityTerminalLogin(method)
      ? { DISPLAY: undefined, WAYLAND_DISPLAY: undefined }
      : undefined,
};
