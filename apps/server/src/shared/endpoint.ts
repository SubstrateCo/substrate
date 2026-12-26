import type { ServiceResult } from "@substrate/contracts/result";
import type { Committed } from "@substrate/database";

import type { CommittedPublisher } from "./committed";
import { respond, respondCancellable, v } from "./http";
import type { ScopeEnv, Scopes } from "./scope/scope";
import type { DeviceScope, InstallationScope, UserScope, WorkspaceScope } from "./scope/types";
import { serviceResult } from "./service-result";
import type { Context, Input, MiddlewareHandler, ValidationTargets } from "hono";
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
  function scopedResult<
    Scope,
    I extends Input,
    T extends Target,
    S extends z.ZodType,
    R extends ServiceResult<unknown>,
  >(
    guard: MiddlewareHandler<ScopeEnv<Scope>, string, I>,
    target: T,
    schema: S,
    work: (scope: Scope, input: z.output<S>) => Promise<R>,
  ) {
    return [
      v(target, schema),
      guard,
      async (c: Context<ScopeEnv<Scope>, string, Validated<T, S>>) =>
        respond(c, await work(c.var.scope, readValid(c, target, schema))),
    ] as const;
  }

  function scopedParamResult<
    Scope,
    I extends Input,
    P extends z.ZodType,
    T extends Target,
    S extends z.ZodType,
    R extends ServiceResult<unknown>,
  >(
    guard: MiddlewareHandler<ScopeEnv<Scope>, string, I>,
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: Scope, param: z.output<P>, input: z.output<S>) => Promise<R>,
  ) {
    return [
      v("param", paramSchema),
      v(target, schema),
      guard,
      async (c: Context<ScopeEnv<Scope>, string, Validated<"param", P> & Validated<T, S>>) =>
        respond(
          c,
          await work(c.var.scope, readValid(c, "param", paramSchema), readValid(c, target, schema)),
        ),
    ] as const;
  }

  function scoped<Scope, I extends Input, T extends Target, S extends z.ZodType, R>(
    guard: MiddlewareHandler<ScopeEnv<Scope>, string, I>,
    target: T,
    schema: S,
    work: (scope: Scope, input: z.output<S>) => Promise<R>,
  ) {
    return scopedResult(guard, target, schema, (scope, input) =>
      serviceResult(() => work(scope, input)),
    );
  }

  function scopedParam<
    Scope,
    I extends Input,
    P extends z.ZodType,
    T extends Target,
    S extends z.ZodType,
    R,
  >(
    guard: MiddlewareHandler<ScopeEnv<Scope>, string, I>,
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: Scope, param: z.output<P>, input: z.output<S>) => Promise<R>,
  ) {
    return scopedParamResult(guard, paramSchema, target, schema, (scope, param, input) =>
      serviceResult(() => work(scope, param, input)),
    );
  }

  function user<R>(work: (scope: UserScope) => Promise<R>) {
    return [
      scopes.user(),
      async (c: Context<ScopeEnv<UserScope>, string, BlankInput>) =>
        respond(c, await serviceResult(() => work(c.var.scope))),
    ] as const;
  }

  function userQuery<S extends z.ZodType, R>(
    schema: S,
    work: (scope: UserScope, input: z.output<S>) => Promise<R>,
  ) {
    return scoped(scopes.user(), "query", schema, work);
  }

  function userJson<S extends z.ZodType, R>(
    schema: S,
    work: (scope: UserScope, input: z.output<S>) => Promise<R>,
  ) {
    return scoped(scopes.user(), "json", schema, work);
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
    return scoped(scopes.workspace(target), target, schema, work);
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
    return scopedParam(scopes.workspace(target), paramSchema, target, schema, work);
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

  function workspaceResult<T extends Target, S extends z.ZodType, R extends ServiceResult<unknown>>(
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, input: z.output<S>) => Promise<R>,
  ) {
    return scopedResult(scopes.workspace(target), target, schema, work);
  }

  function workspaceParamResult<
    P extends z.ZodType,
    T extends Target,
    S extends z.ZodType,
    R extends ServiceResult<unknown>,
  >(
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, param: z.output<P>, input: z.output<S>) => Promise<R>,
  ) {
    return scopedParamResult(scopes.workspace(target), paramSchema, target, schema, work);
  }

  function member<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: WorkspaceScope, input: z.output<S>) => Promise<R>,
  ) {
    return scoped(scopes.member(target), target, schema, work);
  }

  function installation<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: InstallationScope, input: z.output<S>) => Promise<R>,
  ) {
    return scoped(scopes.installation(target), target, schema, work);
  }

  function device<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: DeviceScope, input: z.output<S>) => Promise<R>,
  ) {
    return scoped(scopes.device(target), target, schema, work);
  }

  function deviceWrite<T extends Target, S extends z.ZodType, R>(
    target: T,
    schema: S,
    work: (scope: DeviceScope, input: z.output<S>) => Promise<Committed<R>>,
  ) {
    return device(target, schema, async (scope, input) => publish(await work(scope, input)));
  }

  function deviceParam<P extends z.ZodType, T extends Target, S extends z.ZodType, R>(
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: DeviceScope, param: z.output<P>, input: z.output<S>) => Promise<R>,
  ) {
    return scopedParam(scopes.device(target), paramSchema, target, schema, work);
  }

  function deviceParamWrite<P extends z.ZodType, T extends Target, S extends z.ZodType, R>(
    paramSchema: P,
    target: T,
    schema: S,
    work: (scope: DeviceScope, param: z.output<P>, input: z.output<S>) => Promise<Committed<R>>,
  ) {
    return deviceParam(paramSchema, target, schema, async (scope, param, input) =>
      publish(await work(scope, param, input)),
    );
  }

  return {
    scopes,
    publish,
    user,
    userQuery,
    userJson,
    userWrite,
    workspace,
    workspaceWrite,
    workspaceCancellable,
    workspaceParam,
    workspaceParamWrite,
    workspaceResult,
    workspaceParamResult,
    member,
    installation,
    device,
    deviceWrite,
    deviceParam,
    deviceParamWrite,
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
