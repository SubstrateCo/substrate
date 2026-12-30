import type { AcpAuthMethod } from "../../acp/api.ts";
import type { AcpAuthStrategy } from "../../acp/auth/strategy.ts";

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
