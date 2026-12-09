import { runtimeLimits } from "../../limits.ts";
import type { AcpConfigOption } from "../api.ts";
import type { AcpDriverConnection, AcpSessionOpened } from "../driver.ts";
import { z } from "zod";

const { diagnosticCodeMaxCharacters: codeMaxCharacters } = runtimeLimits.acp;
const diagnosticCode = z.object({ code: z.union([z.string().max(codeMaxCharacters), z.number()]) });
const modelId = z.string();
const authState = z.enum(["authenticated", "unauthenticated", "not_required", "unknown"]);

export type AcpDiagnosticFields = Record<string, string | number | boolean | null>;
export type AcpDiagnosticLog = (event: string, fields: AcpDiagnosticFields) => void;

interface DiagnosticErrorFields {
  code: string | number;
  causeCode?: string | number;
  cancelled?: boolean;
  timedOut?: boolean;
}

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
  const fields: DiagnosticErrorFields = {
    code: diagnosticCode.safeParse(error).data?.code ?? "unknown",
  };
  if (error instanceof Error) {
    const cause = diagnosticCode.safeParse(error.cause).data?.code;
    if (cause !== undefined) fields.causeCode = cause;
    if (error.name === "AbortError") fields.cancelled = true;
    if (error.name === "TimeoutError") fields.timedOut = true;
  }
  return fields;
}

export async function logOperation<T>(
  log: ReturnType<typeof diagnosticLog>,
  operation: string,
  run: () => Promise<T>,
  context: AcpDiagnosticFields = {},
): Promise<T> {
  const started = Date.now();
  const fields = { ...context, operation, operationId: crypto.randomUUID() };
  log("acp.operation.started", { ...fields, level: "info" });
  try {
    const result = await run();
    const completed = {
      ...fields,
      level: "info",
      ms: Date.now() - started,
    };
    if (operation === "authStatus") {
      const status = z.object({ state: authState }).safeParse(result);
      if (status.success) {
        log("acp.operation.completed", {
          ...completed,
          status: status.data.state,
          level: status.data.state === "unauthenticated" ? "warn" : "info",
        });
        return result;
      }
    }
    log("acp.operation.completed", completed);
    return result;
  } catch (error) {
    log("acp.operation.failed", {
      level: "error",
      ...fields,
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
      logOperation(log, "loadSession", () => opened(() => connection.loadSession(...args)), {
        nativeSessionId: args[0],
      }),
    resumeSession: (...args) =>
      logOperation(log, "resumeSession", () => opened(() => connection.resumeSession(...args)), {
        nativeSessionId: args[0],
      }),
    closeSession: (...args) =>
      logOperation(log, "closeSession", () => connection.closeSession(...args), {
        nativeSessionId: args[0],
      }),
    deleteSession: (...args) =>
      logOperation(log, "deleteSession", () => connection.deleteSession(...args), {
        nativeSessionId: args[0],
      }),
    sessionOptions: (...args) =>
      logOperation(log, "sessionOptions", () =>
        configured(() => connection.sessionOptions(...args)),
      ),
    setConfigOption: (...args) =>
      logOperation(log, "setConfigOption", () =>
        configured(() => connection.setConfigOption(...args)),
      ),
    prompt: (...args) =>
      logOperation(log, "prompt", () => connection.prompt(...args), { nativeSessionId: args[0] }),
    cancel: (...args) =>
      logOperation(log, "cancel", () => connection.cancel(...args), { nativeSessionId: args[0] }),
    steer: (...args) =>
      logOperation(log, "steer", () => connection.steer(...args), { nativeSessionId: args[0] }),
    authenticate: (...args) =>
      logOperation(log, "authenticate", () => connection.authenticate(...args)),
    logout: (...args) => logOperation(log, "logout", () => connection.logout(...args)),
    authStatus: (...args) => logOperation(log, "authStatus", () => connection.authStatus(...args)),
  };
}
