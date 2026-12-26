import type { Committed } from "@substrate/database";

import type { CommittedPublisher } from "./committed";
import { respond, respondCancellable, v } from "./http";
import type { ScopeEnv, Scopes } from "./scope/scope";
import type { UserScope, WorkspaceScope } from "./scope/types";
import { serviceResult } from "./service-result";
import type { Context, MiddlewareHandler, ValidationTargets } from "hono";
import type { BlankInput } from "hono/types";
import type { z } from "zod";

type Target = "json" | "query";
type Validated<T extends keyof ValidationTargets, S extends z.ZodType> =
  ReturnType<typeof v<T, S>> extends MiddlewareHandler<infer _E, string, infer I, infer _R>
    ? I
    : never;

function readValid<T extends keyof ValidationTargets, S extends z.ZodType>(
  c: Context,
  target: T,
  _schema: S,
): z.output<S> {
  // SAFETY: v(target, schema) runs before this handler and populates c.req.valid(target) with z.output<S>.
  return (c.req.valid as (t: keyof ValidationTargets) => z.output<S>)(target);
}

export function createEndpoints(scopes: Scopes, publish: CommittedPublisher) {
  function user<R>(work: (scope: UserScope) => Promise<R>) {
    return [
      scopes.user(),
      async (c: Context<ScopeEnv<UserScope>, string, BlankInput>) =>
        respond(c, await serviceResult(() => work(c.var.scope))),
    ] as const;
  }

  function userJson<S extends z.ZodType, R>(
    schema: S,
    work: (scope: UserScope, input: z.output<S>) => Promise<R>,
  ) {
    return [
      v("json", schema),
      scopes.user(),
      async (c: Context<ScopeEnv<UserScope>, string, Validated<"json", S>>) =>
        respond(c, await serviceResult(() => work(c.var.scope, readValid(c, "json", schema)))),
    ] as const;
  }

  function userWrite<S extends z.ZodType, R>(
    schema: S,
    work: (scope: UserScope, input: z.output<S>) => Promise<Committed<R>>,
  ) {
    return userJson(schema, async (scope, input) => publish(await work(scope, input)));
  }

  function workspace<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, input: z.output<S>) => Promise<R>,
  ) {
    return [
      v(target, schema),
      scopes.workspace(target),
      async (c: Context<ScopeEnv<WorkspaceScope>, string, Validated<T, S>>) =>
        respond(c, await serviceResult(() => work(c.var.scope, readValid(c, target, schema)))),
    ] as const;
  }

  function workspaceWrite<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, input: z.output<S>) => Promise<Committed<R>>,
  ) {
    return workspace(target, schema, async (scope, input) => publish(await work(scope, input)));
  }

  function workspaceCancellable<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, input: z.output<S>, signal: AbortSignal) => Promise<R>,
  ) {
    return [
      v(target, schema),
      scopes.workspace(target),
      async (c: Context<ScopeEnv<WorkspaceScope>, string, Validated<T, S>>) =>
        respondCancellable(c, (signal) =>
          serviceResult(() => work(c.var.scope, readValid(c, target, schema), signal), signal),
        ),
    ] as const;
  }

  function workspaceParam<P extends z.ZodType, T extends Target, S extends z.ZodType, R>(
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, param: z.output<P>, input: z.output<S>) => Promise<R>,
  ) {
    return [
      v("param", paramSchema),
      v(target, schema),
      scopes.workspace(target),
      async (
        c: Context<ScopeEnv<WorkspaceScope>, string, Validated<"param", P> & Validated<T, S>>,
      ) =>
        respond(
          c,
          await serviceResult(() =>
            work(c.var.scope, readValid(c, "param", paramSchema), readValid(c, target, schema)),
          ),
        ),
    ] as const;
  }

  function workspaceParamWrite<P extends z.ZodType, T extends Target, S extends z.ZodType, R>(
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, param: z.output<P>, input: z.output<S>) => Promise<Committed<R>>,
  ) {
    return workspaceParam(paramSchema, target, schema, async (scope, param, input) =>
      publish(await work(scope, param, input)),
    );
  }

  return {
    publish,
    user,
    userJson,
    userWrite,
    workspace,
    workspaceWrite,
    workspaceCancellable,
    workspaceParam,
    workspaceParamWrite,
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
