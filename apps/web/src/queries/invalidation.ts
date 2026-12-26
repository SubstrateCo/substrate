import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { invalidateTargets, type QueryTarget } from "./targets";

type InvalidationResult = Promise<void | readonly void[]> | void;

type InvalidationTarget<TArgs extends unknown[]> =
  | QueryTarget[]
  | ((client: QueryClient, ...args: TArgs) => InvalidationResult);

type MutationErrorOptions = {
  errorMessage?: string;
};

function mutationMeta(errorMessage?: string) {
  return errorMessage ? { errorMessage } : undefined;
}

function runInvalidation<TArgs extends unknown[]>(
  client: QueryClient,
  invalidate: InvalidationTarget<TArgs>,
  ...args: TArgs
) {
  return Array.isArray(invalidate)
    ? invalidateTargets(client, invalidate)
    : invalidate(client, ...args);
}

export function useInvalidatingMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  invalidate: InvalidationTarget<[data: TData, variables: TVariables]>,
  options?: MutationErrorOptions,
) {
  const client = useQueryClient();
  return useMutation({
    meta: mutationMeta(options?.errorMessage),
    mutationFn,
    onSuccess: (data, variables) => runInvalidation(client, invalidate, data, variables),
  });
}

export function useSettlingMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  invalidate: InvalidationTarget<[variables: TVariables]>,
  options?: MutationErrorOptions & { gcTime?: number },
) {
  const client = useQueryClient();
  const { errorMessage, ...mutationOptions } = options ?? {};
  return useMutation({
    ...mutationOptions,
    meta: mutationMeta(errorMessage),
    mutationFn,
    onSettled: (_data, _error, variables) => runInvalidation(client, invalidate, variables),
  });
}

export function useQueryDataMutation<TData, TVariables = void>(
  queryKey: QueryKey,
  mutationFn: (variables: TVariables) => Promise<TData>,
  options?: MutationErrorOptions,
) {
  const client = useQueryClient();
  return useMutation({
    meta: mutationMeta(options?.errorMessage),
    mutationFn,
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
    },
  });
}
