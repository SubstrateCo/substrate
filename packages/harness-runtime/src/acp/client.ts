import { HarnessError, unsupported } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall, runLifecycle } from "../native.ts";
import type { AcpConfigOption, AcpLaunch } from "./api.ts";
import {
  connectAcp,
  type AcpConnectDeps,
  type AcpLiveConnection,
} from "./connection/connection.ts";
import type { AcpDiagnosticFields } from "./connection/diagnostics.ts";
import type {
  AcpDriverHandlers,
  AcpOutput,
  AcpSessionOpened,
  AcpSessionSetup,
  AcpUpdate,
} from "./driver.ts";
import { Deferred, Effect } from "effect";

const { setupTimeoutMs, closeTimeoutMs, commandsWaitMs } = runtimeLimits.acp;

interface OpenSessionOptions {
  setup: AcpSessionSetup;
  resumeId?: string;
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
  private replaying = false;
  private id: string | undefined;
  private closing: Promise<void> | undefined;
  private live: AcpLiveConnection | undefined;
  private disconnected = false;

  constructor(private readonly onUpdate: (update: AcpOutput) => void) {}

  get connection() {
    if (!this.live) throw new HarnessError("not-connected", "The ACP client is not connected.");
    return this.live.connection;
  }

  get sessionId() {
    if (!this.id) throw new HarnessError("not-connected", "The ACP session is not open.");
    return this.id;
  }

  owns(sessionId: string | undefined) {
    return this.id !== undefined && sessionId === this.id;
  }

  log(event: string, fields: AcpDiagnosticFields) {
    this.live?.log(event, fields);
  }

  async connect(
    launch: AcpLaunch,
    cwd: string,
    handlers: Omit<AcpDriverHandlers, "update">,
    signal: AbortSignal,
    deps: AcpConnectDeps,
  ) {
    this.live = await connectAcp(
      launch,
      cwd,
      { ...handlers, update: (sessionId, update) => this.receive(sessionId, update) },
      signal,
      deps,
    );
    void this.live.connection.closed.then(() => {
      this.disconnected = true;
    });
  }

  private receive(sessionId: string, update: AcpUpdate) {
    if (this.early) this.early.push({ sessionId, update });
    else if (sessionId === this.id) this.update(update);
  }

  private update(update: AcpUpdate) {
    if (update.type === "commands") {
      this.commands.clear();
      for (const name of update.names) this.commands.add(name);
      this.receivedCommands = true;
      Deferred.doneUnsafe(this.commandsSeen, Effect.void);
    } else if (update.type === "config") this.configOptions = update.options;
    else if (!this.replaying) this.onUpdate(update);
  }

  openSession(options: OpenSessionOptions) {
    return runLifecycle(
      Effect.gen({ self: this }, function* () {
        const { setup, resumeId, model } = options;
        const connection = this.connection;
        const signal = () => AbortSignal.timeout(setupTimeoutMs);
        let opened: AcpSessionOpened;
        if (resumeId) {
          this.id = resumeId;
          this.early = undefined;
          if (connection.capabilities.resume)
            opened = yield* nativeCall(() => connection.resumeSession(resumeId, setup, signal()));
          else if (connection.capabilities.loadSession) {
            this.replaying = true;
            opened = yield* nativeCall(() =>
              connection.loadSession(resumeId, setup, signal()),
            ).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  this.replaying = false;
                }),
              ),
            );
          } else unsupported("The agent cannot resume ACP sessions.");
        } else {
          if (model && connection.capabilities.sessionOptions) {
            const options = yield* nativeCall(() => connection.sessionOptions(setup.cwd, signal()));
            const option = this.modelOption(options, model);
            setup.configOptions = [{ id: option.id, value: { type: "select", value: model } }];
          }
          opened = yield* nativeCall(() => connection.newSession(setup, signal()));
          this.id = opened.sessionId;
          const early = this.early ?? [];
          this.early = undefined;
          for (const entry of early) if (entry.sessionId === this.id) this.update(entry.update);
        }
        if (!this.configOptions.length) this.configOptions = opened.configOptions;
        if (model) {
          if (!setup.configOptions) {
            const option = this.modelOption(this.configOptions, model);
            this.configOptions = yield* nativeCall(() =>
              connection.setConfigOption(
                this.sessionId,
                option.id,
                { type: "select", value: model },
                signal(),
              ),
            );
          }
          const option = this.configOptions.find((entry) => entry.category === "model");
          if (option?.type !== "select" || option.currentValue !== model)
            throw new HarnessError("invalid-model", `The agent did not confirm model ${model}.`);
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
        this.live?.log("acp.session.ready", {
          level: "info",
          nativeSessionId: this.sessionId,
          commandsReceived: this.receivedCommands,
          commandCount: this.commands.size,
        });
      }),
    );
  }

  private modelOption(options: AcpConfigOption[], model: string) {
    const option = options.find((entry) => entry.category === "model");
    if (!option) unsupported("The agent offers no model option.");
    if (option.type !== "select" || !option.values.some((value) => value.value === model))
      throw new HarnessError("invalid-model", `The agent does not offer model ${model}.`);
    return option;
  }

  close() {
    if (this.closing) return this.closing;
    this.closing = this.closeConnection();
    return this.closing;
  }

  private async closeConnection() {
    const live = this.live;
    if (!live) return;
    const id = this.id;
    const close =
      !this.disconnected && id && live.connection.capabilities.close
        ? nativeCall(() =>
            live.connection.closeSession(id, AbortSignal.timeout(closeTimeoutMs)),
          ).pipe(Effect.ignore)
        : Effect.void;
    await runLifecycle(close.pipe(Effect.andThen(nativeCall(() => live.close()))));
  }
}
