import type { ServiceResult } from "@substrate/contracts/result";
import type { Committed } from "@substrate/database";

import { committedMutation, type CommittedPublisher } from "./committed";
import { respond, respondCancellable, v } from "./http";
import type { ScopeEnv, Scopes } from "./scope/scope";
import type { UserScope, WorkspaceScope } from "./scope/types";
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
  const mutate = committedMutation(publish);

  function scoped<Scope, I extends Input>(
    guard: (target: Target) => MiddlewareHandler<ScopeEnv<Scope>, string, I>,
  ) {
    function result<T extends Target, S extends z.ZodType, R extends ServiceResult<unknown>>(
      target: T,
      schema: S,
      work: (scope: Scope, input: z.output<S>) => Promise<R>,
    ) {
      return [
        v(target, schema),
        guard(target),
        async (c: Context<ScopeEnv<Scope>, string, Validated<T, S>>) =>
          respond(c, await work(c.var.scope, readValid(c, target, schema))),
      ] as const;
    }

    function paramResult<
      P extends z.ZodType,
      T extends Target,
      S extends z.ZodType,
      R extends ServiceResult<unknown>,
    >(
      paramSchema: P,
      target: T,
      schema: S,
      work: (scope: Scope, param: z.output<P>, input: z.output<S>) => Promise<R>,
    ) {
      return [
        v("param", paramSchema),
        v(target, schema),
        guard(target),
        async (c: Context<ScopeEnv<Scope>, string, Validated<"param", P> & Validated<T, S>>) =>
          respond(
            c,
            await work(
              c.var.scope,
              readValid(c, "param", paramSchema),
              readValid(c, target, schema),
            ),
          ),
      ] as const;
    }

    function read<T extends Target, S extends z.ZodType, R>(
      target: T,
      schema: S,
      work: (scope: Scope, input: z.output<S>) => Promise<R>,
    ) {
      return result(target, schema, (scope, input) => serviceResult(() => work(scope, input)));
    }

    function write<T extends Target, S extends z.ZodType, R>(
      target: T,
      schema: S,
      work: (scope: Scope, input: z.output<S>) => Promise<Committed<R>>,
    ) {
      return result(target, schema, (scope, input) => mutate(() => work(scope, input)));
    }

    function param<P extends z.ZodType, T extends Target, S extends z.ZodType, R>(
      paramSchema: P,
      target: T,
      schema: S,
      work: (scope: Scope, param: z.output<P>, input: z.output<S>) => Promise<R>,
    ) {
      return paramResult(paramSchema, target, schema, (scope, param, input) =>
        serviceResult(() => work(scope, param, input)),
      );
    }

    function paramWrite<P extends z.ZodType, T extends Target, S extends z.ZodType, R>(
      paramSchema: P,
      target: T,
      schema: S,
      work: (scope: Scope, param: z.output<P>, input: z.output<S>) => Promise<Committed<R>>,
    ) {
      return paramResult(paramSchema, target, schema, (scope, param, input) =>
        mutate(() => work(scope, param, input)),
      );
    }

    return { read, write, param, paramWrite, result, paramResult };
  }

  const account = scoped(scopes.user);
  const workspace = scoped(scopes.workspace);
  const device = scoped(scopes.device);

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
    return account.read("query", schema, work);
  }

  function userJson<S extends z.ZodType, R>(
    schema: S,
    work: (scope: UserScope, input: z.output<S>) => Promise<R>,
  ) {
    return account.read("json", schema, work);
  }

  function userWrite<S extends z.ZodType, R>(
    schema: S,
    work: (scope: UserScope, input: z.output<S>) => Promise<Committed<R>>,
  ) {
    return account.write("json", schema, work);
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

  return {
    scopes,
    publish,
    user,
    userQuery,
    userJson,
    userWrite,
    workspace: workspace.read,
    workspaceWrite: workspace.write,
    workspaceCancellable,
    workspaceParam: workspace.param,
    workspaceParamWrite: workspace.paramWrite,
    workspaceResult: workspace.result,
    workspaceParamResult: workspace.paramResult,
    member: scoped(scopes.member).read,
    installation: scoped(scopes.installation).read,
    device: device.read,
    deviceWrite: device.write,
    deviceParam: device.param,
    deviceParamWrite: device.paramWrite,
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
