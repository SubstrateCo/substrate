import { HarnessError } from "../errors.ts";
import type { JsonValue } from "../json.ts";
import { runtimeLimits } from "../limits.ts";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";

const { requestTimeoutMs } = runtimeLimits.requests;

export class PendingRequests {
  private readonly requests = new Map<
    string,
    {
      resolve(value: JsonValue | undefined): void;
      reject(error: Error): void;
    }
  >();

  request<R>(
    emit: (id: string) => void,
    parse: (value: JsonValue | undefined) => R,
    signal?: AbortSignal,
  ): Promise<R> {
    const id = randomUUID();
    const cancelled = () => new HarnessError("request-cancelled", "Native request was cancelled.");
    const wait = Effect.callback<R, Error>((resume) => {
      const finish = () => {
        signal?.removeEventListener("abort", abort);
        this.requests.delete(id);
      };
      const abort = () => {
        finish();
        resume(Effect.fail(cancelled()));
      };
      this.requests.set(id, {
        resolve: (value) => {
          const parsed = parse(value);
          finish();
          resume(Effect.succeed(parsed));
        },
        reject: (error) => {
          finish();
          resume(Effect.fail(error));
        },
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      else {
        try {
          emit(id);
        } catch (error) {
          finish();
          throw error;
        }
      }
      return Effect.sync(finish);
    });
    return Effect.runPromise(
      wait.pipe(
        Effect.timeoutOrElse({
          duration: requestTimeoutMs,
          orElse: () => Effect.fail(cancelled()),
        }),
      ),
    );
  }
  respond(id: string, value: JsonValue | undefined): void {
    const request = this.requests.get(id);
    if (!request)
      throw new HarnessError(
        "unknown-request",
        "Request is absent, expired, or belongs to a different session.",
      );
    request.resolve(value);
  }
  cancel(): void {
    for (const request of this.requests.values())
      request.reject(new HarnessError("disconnected", "Native connection ended."));
    this.requests.clear();
  }
}
