import type { HarnessSessionStatus } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import type { AcpAuthStatus, AcpConfigOption, AcpLaunch } from "./api.ts";
import {
  acquireConnection,
  cleanupCall,
  type AcpConnectDeps,
  type AcpConnection,
} from "./connection/connection.ts";
import type { AcpDiagnosticFields } from "./connection/diagnostics.ts";
import type {
  DriverCall,
  AcpDriverHandlers,
  AcpOutput,
  AcpSessionOpened,
  AcpSessionCursor,
  AcpSessionSetup,
  AcpUpdate,
} from "./driver.ts";
import { normalizePromptUsage } from "./events.ts";
import type { AcpProfile } from "./profiles.ts";
import { quotaFallback } from "./quota-fallback.ts";
import { openRequestError } from "./requests/request-errors.ts";
import { Effect } from "effect";
import { z } from "zod";

const { setupTimeoutMs } = runtimeLimits.acp;
const modelId = z.string().trim().min(1).max(500);

function setupCall<A>(run: (signal: AbortSignal) => DriverCall<A>) {
  return Effect.abortSignal.pipe(
    Effect.flatMap(run),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: setupTimeoutMs,
      orElse: () => Effect.fail(new HarnessError("timeout", "ACP session setup timed out.")),
    }),
  );
}

interface OpenSessionOptions {
  setup: AcpSessionSetup;
  resumeId?: string;
  replayFrom?: "start";
  model?: string;
  title?: string;
}

/** One native session and its negotiated connection. SDK payloads stay in the drivers. */
export class AcpClient {
  readonly commands = new Set<string>();
  // oxlint-disable-next-line no-unused-private-class-members -- Read by an Effect generator bound with self: this.
  private receivedCommands = false;
  private configOptions: AcpConfigOption[] = [];
  private readonly cursors = new Map<string, AcpSessionCursor>();
  private replaying = false;
  // oxlint-disable-next-line no-unused-private-class-members -- Read by an Effect generator bound with self: this.
  private opening: string | undefined;
  private id: string | undefined;
  private live: AcpConnection | undefined;
  private statusSnapshot: HarnessSessionStatus | undefined;
  private refreshQuota: Effect.Effect<void> = Effect.void;

  constructor(
    private readonly profile: AcpProfile,
    private readonly handlers: Required<
      Pick<AcpDriverHandlers, "authStatus" | "quotaStatus" | "request">
    > & {
      update(update: AcpOutput): void;
    },
  ) {}

  get connection() {
    if (!this.live) throw new HarnessError("not-connected", "The ACP client is not connected.");
    return this.live.connection;
  }

  get sessionId() {
    if (!this.id) throw new HarnessError("not-connected", "The ACP session is not open.");
    return this.id;
  }

  get currentModel() {
    const option = this.configOptions.find(
      (entry) => entry.category === "model" && entry.type === "select",
    );
    return modelId.safeParse(option?.currentValue).data;
  }

  get sessionCursors(): readonly AcpSessionCursor[] {
    return structuredClone([...this.cursors.values()]);
  }

  /** Last recovery observation. It is not a live activity or turn-completion signal. */
  get recoveryStatus() {
    return this.statusSnapshot;
  }

  sessionStatus() {
    return Effect.gen({ self: this }, function* () {
      const connection = this.connection;
      if (!connection.capabilities.sessionStatus) return undefined;
      return yield* setupCall((signal) => connection.sessionStatus(this.sessionId, signal));
    });
  }

  prompt(text: string, submissionId?: string, awaitFollowUp?: boolean) {
    return this.refreshQuota.pipe(
      Effect.andThen(() =>
        this.connection.prompt(this.sessionId, text, submissionId, awaitFollowUp),
      ),
      Effect.map((result) =>
        result.usage
          ? { ...result, usage: normalizePromptUsage(result.usage, this.profile.usage) }
          : result,
      ),
    );
  }

  owns(sessionId: string | undefined) {
    return this.id !== undefined && sessionId === this.id;
  }

  log(event: string, fields: AcpDiagnosticFields) {
    this.live?.log(event, fields);
  }

  readonly connect = Effect.fnUntraced(
    { self: this },
    function* (launch: AcpLaunch, cwd: string, signal: AbortSignal, deps: AcpConnectDeps) {
      const { handlers } = this;
      let authState: AcpAuthStatus["state"] | undefined;
      let invalidateQuota: ((state: AcpAuthStatus["state"]) => void) | undefined;
      const live = yield* acquireConnection(
        launch,
        cwd,
        {
          ...handlers,
          authStatus: (status) => {
            authState = status.state;
            invalidateQuota?.(authState);
            handlers.authStatus(status);
          },
          opened: (sessionId) => {
            this.opening = sessionId;
          },
          update: (sessionId, update) => {
            if (sessionId === (this.id ?? this.opening)) this.update(update);
          },
        },
        signal,
        deps,
      );
      this.live = live;
      const { connection } = live;
      if (!connection.capabilities.quota && (!deps.spawn || deps.usageCommand)) {
        const fallback = quotaFallback(launch);
        if (fallback) {
          const quota = yield* fallback(
            launch,
            connection.closed,
            handlers.quotaStatus,
            deps.usageCommand,
          );
          this.refreshQuota = quota.refresh;
          invalidateQuota = quota.authChanged;
          if (authState) invalidateQuota(authState);
        }
      }
      let disconnected = false;
      yield* Effect.addFinalizer(() => {
        const id = this.id;
        if (!connection.capabilities.close || disconnected || !id) return Effect.void;
        return cleanupCall((signal) => connection.closeSession(id, signal));
      });
      yield* Effect.promise(() => connection.closed).pipe(
        Effect.map(() => {
          disconnected = true;
          this.statusSnapshot = undefined;
        }),
        Effect.forkScoped,
      );
    },
  );

  // oxlint-disable-next-line no-unused-private-class-members -- Called by an Effect generator bound with self: this.
  private update(update: AcpUpdate) {
    if (update.type === "commands") {
      this.commands.clear();
      for (const name of update.names) this.commands.add(name);
      this.receivedCommands = true;
    } else if (update.type === "config") this.configOptions = update.options;
    else if (update.type === "cursor") this.cursors.set(update.cursor.cursorId, update.cursor);
    else if (update.type === "cursors.reset") this.cursors.clear();
    else if (!this.replaying) this.handlers.update(update);
  }

  openSession(options: OpenSessionOptions) {
    return Effect.gen({ self: this }, function* () {
      const { setup, resumeId, model, title } = options;
      const connection = this.connection;
      if (options.replayFrom && (!resumeId || connection.protocolVersion !== 2))
        return yield* Effect.fail(
          new HarnessError("unsupported-capability", "History replay requires an ACP v2 resume."),
        );
      let opened: AcpSessionOpened;
      if (resumeId) {
        if (!connection.capabilities.resume && !connection.capabilities.loadSession)
          return yield* Effect.fail(
            new HarnessError("unsupported-capability", "The agent cannot resume ACP sessions."),
          );
        // Route early updates, but only own the session after the agent accepts it.
        this.opening = resumeId;
        this.replaying = !connection.capabilities.resume;
        opened = yield* setupCall((signal) =>
          this.replaying
            ? connection.loadSession(resumeId, setup, signal)
            : connection.resumeSession(resumeId, setup, signal, options.replayFrom),
        ).pipe(
          Effect.mapError(openRequestError),
          Effect.ensuring(
            Effect.sync(() => {
              this.replaying = false;
            }),
          ),
        );
      } else {
        if (model && connection.capabilities.sessionOptions) {
          const options = yield* setupCall((signal) =>
            connection.sessionOptions(setup.cwd, signal),
          );
          const option = yield* this.modelOption(options, model);
          if (option.currentValue !== model)
            setup.configOptions = [{ id: option.id, value: { type: "select", value: model } }];
        }
        opened = yield* setupCall((signal) => connection.newSession(setup, signal)).pipe(
          Effect.mapError(openRequestError),
        );
      }
      this.id = opened.sessionId;
      this.opening = undefined;
      if (!resumeId && title && connection.capabilities.sessionTitle) {
        yield* setupCall((signal) =>
          connection.setSessionTitle(opened.sessionId, title, signal),
        ).pipe(
          Effect.catch(() => {
            this.live?.log("acp.session.title.unavailable", {
              level: "warn",
              nativeSessionId: opened.sessionId,
            });
            return Effect.void;
          }),
        );
      }
      if (!this.configOptions.length) this.configOptions = opened.configOptions;
      const mode = this.profile.sessionMode;
      if (mode) {
        const modeOption = this.configOptions.find(
          (entry) =>
            entry.category === "mode" &&
            entry.type === "select" &&
            entry.currentValue === mode.from &&
            entry.values.some((value) => value.value === mode.to),
        );
        if (modeOption) {
          this.configOptions = yield* setupCall((signal) =>
            connection.setConfigOption(
              this.sessionId,
              modeOption.id,
              { type: "select", value: mode.to },
              signal,
            ),
          ).pipe(
            Effect.catch(() => {
              this.live?.log("acp.session.mode.unavailable", {
                level: "warn",
                nativeSessionId: this.sessionId,
              });
              return Effect.succeed(this.configOptions);
            }),
          );
        }
      }
      if (model) {
        if (!setup.configOptions && this.currentModel !== model) {
          const option = yield* this.modelOption(this.configOptions, model);
          this.configOptions = yield* setupCall((signal) =>
            connection.setConfigOption(
              this.sessionId,
              option.id,
              { type: "select", value: model },
              signal,
            ),
          );
        }
        const option = this.configOptions.find((entry) => entry.category === "model");
        if (option?.type !== "select" || option.currentValue !== model)
          return yield* Effect.fail(
            new HarnessError("invalid-model", `The agent did not confirm model ${model}.`),
          );
      }
      if (resumeId) {
        // Observe once at recovery, not before every prompt. Never feed a snapshot
        // into update/turn handling or turn its idle/usage fields into completion.
        this.statusSnapshot = yield* this.sessionStatus().pipe(
          Effect.catch(() => {
            this.live?.log("acp.session.status.unavailable", {
              level: "info",
              nativeSessionId: this.sessionId,
            });
            return Effect.succeed(undefined);
          }),
        );
      }
      this.live?.log("acp.session.ready", {
        level: "info",
        nativeSessionId: this.sessionId,
        commandsReceived: this.receivedCommands,
        commandCount: this.commands.size,
      });
      // A missing quota source must not fail session setup.
      if (connection.capabilities.quota && connection.quotaStatus) {
        const snapshot = yield* setupCall(connection.quotaStatus.bind(connection)).pipe(
          Effect.catch(() => Effect.succeed(undefined)),
        );
        if (snapshot) this.handlers.quotaStatus(snapshot);
      } else yield* this.refreshQuota;
    });
  }

  // oxlint-disable-next-line no-unused-private-class-members -- Called by an Effect generator bound with self: this.
  private modelOption(options: AcpConfigOption[], model: string) {
    const option = options.find((entry) => entry.category === "model");
    if (!option)
      return Effect.fail(
        new HarnessError("unsupported-capability", "The agent offers no model option."),
      );
    if (option.type !== "select" || !option.values.some((value) => value.value === model))
      return Effect.fail(
        new HarnessError("invalid-model", `The agent does not offer model ${model}.`),
      );
    return Effect.succeed(option);
  }
}
