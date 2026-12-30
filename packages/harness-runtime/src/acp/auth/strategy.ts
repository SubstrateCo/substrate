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
