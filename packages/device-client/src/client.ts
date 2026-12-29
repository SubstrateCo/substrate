import { deviceDescriptor, deviceHttpV1, type DeviceEvent } from "@substrate/contracts/device-api";

import { deviceError, DeviceClientError, responseError } from "./errors";
import { decodeDeviceEvents } from "./sse";
import type { DeviceTransport } from "./transport";
import { Effect, Stream } from "effect";
import { z } from "zod";

export type DeviceOperation = keyof typeof deviceHttpV1;
export type DeviceInput<K extends DeviceOperation> = z.input<(typeof deviceHttpV1)[K]["input"]>;
export type DeviceOutput<K extends DeviceOperation> = z.output<(typeof deviceHttpV1)[K]["output"]>;
export interface DeviceSession {
  readonly token: string;
  readonly expiresAt: string;
}
export type DeviceRedemption =
  | { kind: "connect-grant"; grant: string; clientPublicKeyThumbprint: string }
  | { kind: "local-bootstrap"; token: string; clientPublicKeyThumbprint: string };
const retryableOperations = new Set<DeviceOperation>([
  "transcripts",
  "runs",
  "runEvents",
  "homedAgents",
  "usage",
  "memoryRead",
  "harnessStatus",
  "harnessModels",
  "harnessInstallRead",
  "harnessSignInRead",
  "harnessSkills",
  "harnessConfig",
  "harnessSkillPackages",
  "harnessSkillPreview",
  "workspaceBrowse",
  "mcpList",
  "mcpCatalogLogos",
]);
const sessionSchema = z.strictObject({ token: z.string().min(1), expiresAt: z.iso.datetime() });

function decode<T>(
  schema: Pick<z.ZodType<T>, "parse">,
  response: Response,
): Effect.Effect<T, DeviceClientError> {
  return Effect.tryPromise({
    try: async () => {
      if (!response.ok) throw responseError(response);
      return schema.parse(await response.json());
    },
    catch: (cause) =>
      cause instanceof DeviceClientError
        ? cause
        : new DeviceClientError({
            code: "protocol",
            message: "The device returned an invalid response.",
          }),
  });
}

export class DeviceClient {
  constructor(
    readonly transport: DeviceTransport,
    private readonly session: () => DeviceSession | undefined = () => undefined,
    private readonly authorize?: (signal?: AbortSignal) => Effect.Effect<void, DeviceClientError>,
    private readonly refresh?: (signal?: AbortSignal) => Effect.Effect<void, DeviceClientError>,
  ) {}

  readonly effect = {
    descriptor: (signal?: AbortSignal) =>
      this.transport
        .request("/v1/descriptor", { signal })
        .pipe(Effect.flatMap((response) => decode(deviceDescriptor, response))),
    redeem: (input: DeviceRedemption, signal?: AbortSignal) =>
      this.transport
        .request("/v1/auth/redeem", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
          signal,
        })
        .pipe(Effect.flatMap((response) => decode(sessionSchema, response))),
    operation: <K extends DeviceOperation>(
      operation: K,
      input: DeviceInput<K>,
      signal?: AbortSignal,
    ): Effect.Effect<DeviceOutput<K>, DeviceClientError> =>
      Effect.gen({ self: this }, function* () {
        if (this.authorize) yield* this.authorize(signal);
        const send = Effect.suspend(() => {
          const session = this.session();
          if (!session)
            return Effect.fail(
              new DeviceClientError({
                code: "unauthorized",
                message: "Connect to this device first.",
              }),
            );
          const contract = deviceHttpV1[operation];
          const parsed = contract.input.safeParse(input);
          if (!parsed.success)
            return Effect.fail(
              new DeviceClientError({ code: "protocol", message: "Invalid device request." }),
            );
          return this.transport
            .request(`/v1/${operation}`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.token}`,
              },
              body: JSON.stringify(parsed.data),
              signal,
            })
            .pipe(
              Effect.flatMap((response) =>
                decode(
                  {
                    // SAFETY: the same closed operation key chooses both the input and output contract.
                    parse: (value) => contract.output.parse(value) as DeviceOutput<K>,
                  },
                  response,
                ),
              ),
            );
        });
        return yield* send.pipe(
          Effect.catchTag("DeviceClientError", (error) =>
            error.code === "unauthorized" && retryableOperations.has(operation) && this.refresh
              ? this.refresh(signal).pipe(Effect.andThen(send))
              : Effect.fail(error),
          ),
        );
      }),
  };

  descriptor = (signal?: AbortSignal) => Effect.runPromise(this.effect.descriptor(signal));
  redeem = (input: DeviceRedemption, signal?: AbortSignal) =>
    Effect.runPromise(this.effect.redeem(input, signal));
  operation = <K extends DeviceOperation>(
    operation: K,
    input: DeviceInput<K>,
    signal?: AbortSignal,
  ) => Effect.runPromise(this.effect.operation(operation, input, signal));

  events(signal?: AbortSignal, onOpen?: () => void) {
    return Stream.unwrap(
      Effect.gen({ self: this }, function* () {
        if (this.authorize) yield* this.authorize(signal);
        const session = this.session();
        if (!session)
          return yield* new DeviceClientError({
            code: "unauthorized",
            message: "Connect to this device first.",
          });
        const abort = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (controller) => Effect.sync(() => controller.abort()),
        );
        const openEvents = (token: string) =>
          this.transport.request("/v1/events", {
            headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` },
            signal: signal ? AbortSignal.any([signal, abort.signal]) : abort.signal,
          });
        let response = yield* openEvents(session.token);
        if (response.status === 401 && this.refresh) {
          yield* this.refresh(signal);
          const renewed = this.session();
          if (!renewed) return yield* responseError(response);
          response = yield* openEvents(renewed.token);
        }
        if (!response.ok) return yield* responseError(response);
        if (
          !response.body ||
          !response.headers.get("Content-Type")?.startsWith("text/event-stream")
        )
          return yield* new DeviceClientError({
            code: "protocol",
            message: "The device did not provide an event stream.",
          });
        onOpen?.();
        return Stream.fromAsyncIterable(decodeDeviceEvents(response.body), deviceError);
      }),
    );
  }

  subscribeEvents(
    onEvent: (event: DeviceEvent) => void,
    onError?: (error: DeviceClientError) => void,
  ) {
    const abort = new AbortController();
    void Effect.runPromise(
      Stream.runForEach(this.events(abort.signal), (event) => Effect.sync(() => onEvent(event))),
      { signal: abort.signal },
    ).catch((cause: unknown) => {
      if (!abort.signal.aborted) onError?.(deviceError(cause));
    });
    return () => abort.abort();
  }

  transcripts = this.method("transcripts");
  runs = this.method("runs");
  runEvents = this.method("runEvents");
  homedAgents = this.method("homedAgents");
  usage = this.method("usage");
  memoryRead = this.method("memoryRead");
  memoryUpdate = this.method("memoryUpdate");
  memoryDelete = this.method("memoryDelete");
  harnessStatus = this.method("harnessStatus");
  harnessSync = this.method("harnessSync");
  harnessModels = this.method("harnessModels");
  harnessQuota = this.method("harnessQuota");
  harnessInstall = this.method("harnessInstall");
  harnessInstallRead = this.method("harnessInstallRead");
  harnessInstallCancel = this.method("harnessInstallCancel");
  harnessSignIn = this.method("harnessSignIn");
  harnessSignInRead = this.method("harnessSignInRead");
  harnessSignInInput = this.method("harnessSignInInput");
  harnessSignInCancel = this.method("harnessSignInCancel");
  harnessSignOut = this.method("harnessSignOut");
  harnessSkills = this.method("harnessSkills");
  harnessSkillSave = this.method("harnessSkillSave");
  harnessSkillDelete = this.method("harnessSkillDelete");
  harnessConfig = this.method("harnessConfig");
  harnessResetDefaults = this.method("harnessResetDefaults");
  harnessSkillPackages = this.method("harnessSkillPackages");
  harnessSkillPreview = this.method("harnessSkillPreview");
  harnessSkillInstallPackage = this.method("harnessSkillInstallPackage");
  harnessSkillRemovePackage = this.method("harnessSkillRemovePackage");
  harnessSkillUpdatePackages = this.method("harnessSkillUpdatePackages");
  harnessSkillUpdateFrequency = this.method("harnessSkillUpdateFrequency");
  browseWorkspaces = this.method("workspaceBrowse");
  setWorkspace = this.method("workspaceSet");
  clearWorkspace = this.method("workspaceClear");
  mcpList = this.method("mcpList");
  mcpSave = this.method("mcpSave");
  mcpDelete = this.method("mcpDelete");
  mcpSetAgent = this.method("mcpSetAgent");
  mcpTest = this.method("mcpTest");
  mcpOAuthChallenge = this.method("mcpOAuthChallenge");
  mcpOAuthCancel = this.method("mcpOAuthCancel");
  mcpOAuthComplete = this.method("mcpOAuthComplete");
  mcpSignOut = this.method("mcpSignOut");
  mcpCatalogLogos = this.method("mcpCatalogLogos");
  mcpFavicon = this.method("mcpFavicon");

  private method<K extends DeviceOperation>(operation: K) {
    return (input: DeviceInput<K>, signal?: AbortSignal) =>
      this.operation(operation, input, signal);
  }
}
