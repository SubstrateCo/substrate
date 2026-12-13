import type { HarnessSessionStatus } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import type { AcpConfigOption, AcpLaunch } from "./api.ts";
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
import { Deferred, Effect } from "effect";
import { z } from "zod";

const { setupTimeoutMs, commandsWaitMs } = runtimeLimits.acp;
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
  commandsWaitMs?: number;
}

/** One native session and its negotiated connection. SDK payloads stay in the drivers. */
export class AcpClient {
  readonly commands = new Set<string>();
  private readonly commandsSeen = Deferred.makeUnsafe<void>();
  private receivedCommands = false;
  private early: { sessionId: string; update: AcpUpdate }[] | undefined = [];
  private configOptions: AcpConfigOption[] = [];
  private readonly cursors = new Map<string, AcpSessionCursor>();
  private replaying = false;
  private resuming: string | undefined;
  private id: string | undefined;
  private live: AcpConnection | undefined;
  private disconnected = false;
  private statusSnapshot: HarnessSessionStatus | undefined;

  constructor(private readonly onUpdate: (update: AcpOutput) => void) {}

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

  owns(sessionId: string | undefined) {
    return this.id !== undefined && sessionId === this.id;
  }

  log(event: string, fields: AcpDiagnosticFields) {
    this.live?.log(event, fields);
  }

  connect(
    launch: AcpLaunch,
    cwd: string,
    handlers: Omit<AcpDriverHandlers, "update">,
    signal: AbortSignal,
    deps: AcpConnectDeps,
  ) {
    return acquireConnection(
      launch,
      cwd,
      { ...handlers, update: (sessionId, update) => this.receive(sessionId, update) },
      signal,
      deps,
    ).pipe(
      Effect.flatMap((live) => {
        this.live = live;
        return Effect.gen({ self: this }, function* () {
          yield* Effect.addFinalizer(() => this.closeSession());
          yield* Effect.promise(() => live.connection.closed).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                this.disconnected = true;
                this.statusSnapshot = undefined;
              }),
            ),
            Effect.forkScoped,
          );
        });
      }),
    );
  }

  private receive(sessionId: string, update: AcpUpdate) {
    if (this.early) this.early.push({ sessionId, update });
    else if (sessionId === (this.id ?? this.resuming)) this.update(update);
  }

  private update(update: AcpUpdate) {
    if (update.type === "commands") {
      this.commands.clear();
      for (const name of update.names) this.commands.add(name);
      this.receivedCommands = true;
      Deferred.doneUnsafe(this.commandsSeen, Effect.void);
    } else if (update.type === "config") this.configOptions = update.options;
    else if (update.type === "cursor") this.cursors.set(update.cursor.cursorId, update.cursor);
    else if (update.type === "cursors.reset") this.cursors.clear();
    else if (!this.replaying) this.onUpdate(update);
  }

  openSession(options: OpenSessionOptions) {
    return Effect.gen({ self: this }, function* () {
      const { setup, resumeId, model } = options;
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
        this.resuming = resumeId;
        this.early = undefined;
        this.replaying = !connection.capabilities.resume;
        opened = yield* setupCall((signal) =>
          this.replaying
            ? connection.loadSession(resumeId, setup, signal)
            : connection.resumeSession(resumeId, setup, signal, options.replayFrom),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              this.resuming = undefined;
              this.replaying = false;
            }),
          ),
        );
        this.id = resumeId;
      } else {
        if (model && connection.capabilities.sessionOptions) {
          const options = yield* setupCall((signal) =>
            connection.sessionOptions(setup.cwd, signal),
          );
          const option = yield* this.modelOption(options, model);
          setup.configOptions = [{ id: option.id, value: { type: "select", value: model } }];
        }
        opened = yield* setupCall((signal) => connection.newSession(setup, signal));
        this.id = opened.sessionId;
        const early = this.early ?? [];
        this.early = undefined;
        for (const entry of early) if (entry.sessionId === this.id) this.update(entry.update);
      }
      if (!this.configOptions.length) this.configOptions = opened.configOptions;
      if (model) {
        if (!setup.configOptions) {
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
      const wait = options.commandsWaitMs ?? commandsWaitMs;
      if (wait > 0 && !this.receivedCommands) {
        this.live?.log("acp.session.waiting", {
          level: "info",
          nativeSessionId: this.sessionId,
          reason: "commands",
          deadlineMs: wait,
        });
        yield* Deferred.await(this.commandsSeen).pipe(Effect.raceFirst(Effect.sleep(wait)));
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
    });
  }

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

  private closeSession() {
    const live = this.live;
    const id = this.id;
    if (!live?.connection.capabilities.close || this.disconnected || !id) return Effect.void;
    return cleanupCall((signal) => live.connection.closeSession(id, signal));
  }
}
