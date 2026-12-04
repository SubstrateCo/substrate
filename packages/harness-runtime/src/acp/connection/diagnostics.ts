import type { AcpConfigOption } from "../api.ts";
import type { AcpDriverConnection, AcpSessionOpened } from "../driver.ts";
import { z } from "zod";

const diagnosticCode = z.object({ code: z.union([z.string().max(128), z.number()]) });
const modelId = z.string();
const authState = z.enum(["authenticated", "unauthenticated", "not_required", "unknown"]);

export type AcpDiagnosticFields = Record<string, string | number | boolean | null>;
export type AcpDiagnosticLog = (event: string, fields: AcpDiagnosticFields) => void;

export function updateDiagnosticModel(context: AcpDiagnosticFields, options: AcpConfigOption[]) {
  const model = options.find((option) => option.category === "model" && option.type === "select");
  const parsed = modelId.safeParse(model?.currentValue);
  if (parsed.success) context.model = parsed.data;
}

export function diagnosticLog(log?: AcpDiagnosticLog, context: AcpDiagnosticFields = {}) {
  return (event: string, fields: AcpDiagnosticFields = {}) => {
    try {
      log?.(event, { ...context, ...fields });
    } catch {
      // Diagnostics must never change an ACP operation's outcome.
    }
  };
}

// oxlint-disable-next-line deslop/no-unknown-parameters -- This boundary parses caught native exceptions for diagnostics.
export function diagnosticError(error: unknown) {
  // Native messages and stacks can contain credentials or user content. Keep only codes.
  return { code: diagnosticCode.safeParse(error).data?.code ?? "unknown" };
}

export async function logOperation<T>(
  log: ReturnType<typeof diagnosticLog>,
  operation: string,
  run: () => Promise<T>,
): Promise<T> {
  const started = Date.now();
  log("acp.operation.started", { level: "info", operation });
  try {
    const result = await run();
    const fields = {
      level: "info",
      operation,
      ms: Date.now() - started,
    };
    if (operation === "authStatus") {
      const status = z.object({ state: authState }).safeParse(result);
      if (status.success) {
        log("acp.operation.completed", {
          ...fields,
          status: status.data.state,
          level: status.data.state === "unauthenticated" ? "warn" : "info",
        });
        return result;
      }
    }
    log("acp.operation.completed", fields);
    return result;
  } catch (error) {
    log("acp.operation.failed", {
      level: "error",
      operation,
      ms: Date.now() - started,
      ...diagnosticError(error),
    });
    throw error;
  }
}

export function observeConnection(
  connection: AcpDriverConnection,
  log: ReturnType<typeof diagnosticLog>,
  context: AcpDiagnosticFields,
): AcpDriverConnection {
  const opened = async (run: () => Promise<AcpSessionOpened>) => {
    const result = await run();
    updateDiagnosticModel(context, result.configOptions);
    return result;
  };
  const configured = async (run: () => Promise<AcpConfigOption[]>) => {
    const result = await run();
    updateDiagnosticModel(context, result);
    return result;
  };
  return {
    ...connection,
    newSession: (...args) =>
      logOperation(log, "newSession", () => opened(() => connection.newSession(...args))),
    loadSession: (...args) =>
      logOperation(log, "loadSession", () => opened(() => connection.loadSession(...args))),
    resumeSession: (...args) =>
      logOperation(log, "resumeSession", () => opened(() => connection.resumeSession(...args))),
    closeSession: (...args) =>
      logOperation(log, "closeSession", () => connection.closeSession(...args)),
    deleteSession: (...args) =>
      logOperation(log, "deleteSession", () => connection.deleteSession(...args)),
    sessionOptions: (...args) =>
      logOperation(log, "sessionOptions", () =>
        configured(() => connection.sessionOptions(...args)),
      ),
    setConfigOption: (...args) =>
      logOperation(log, "setConfigOption", () =>
        configured(() => connection.setConfigOption(...args)),
      ),
    prompt: (...args) => logOperation(log, "prompt", () => connection.prompt(...args)),
    cancel: (...args) => logOperation(log, "cancel", () => connection.cancel(...args)),
    steer: (...args) => logOperation(log, "steer", () => connection.steer(...args)),
    authenticate: (...args) =>
      logOperation(log, "authenticate", () => connection.authenticate(...args)),
    logout: (...args) => logOperation(log, "logout", () => connection.logout(...args)),
    authStatus: (...args) => logOperation(log, "authStatus", () => connection.authStatus(...args)),
  };
}
