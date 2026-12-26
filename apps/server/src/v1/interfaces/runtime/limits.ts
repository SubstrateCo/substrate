export type InterfaceRenderFailure =
  | "invalid_input"
  | "invalid_output"
  | "unavailable"
  | "busy"
  | "failed";

export class InterfaceRenderError extends Error {
  constructor(readonly code: InterfaceRenderFailure) {
    super("Interface rendering could not be completed.");
    this.name = "InterfaceRenderError";
  }
}
