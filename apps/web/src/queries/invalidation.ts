import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { invalidateTargets, type QueryTarget } from "./targets";

type InvalidationResult = Promise<void | readonly void[]> | void;

type SuccessInvalidation<TData, TVariables> =
  | QueryTarget[]
  | ((client: QueryClient, data: TData, variables: TVariables) => InvalidationResult);

type SettledInvalidation<TVariables> =
  | QueryTarget[]
  | ((client: QueryClient, variables: TVariables) => InvalidationResult);

type MutationErrorOptions = {
  errorMessage?: string;
};

function mutationMeta(errorMessage?: string) {
  return errorMessage ? { errorMessage } : undefined;
}

export function useInvalidatingMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  invalidate: SuccessInvalidation<TData, TVariables>,
  options?: MutationErrorOptions,
) {
  const client = useQueryClient();
  return useMutation({
    meta: mutationMeta(options?.errorMessage),
    mutationFn,
    onSuccess: (data, variables) =>
      Array.isArray(invalidate)
        ? invalidateTargets(client, invalidate)
        : invalidate(client, data, variables),
  });
}

export function useSettlingMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  invalidate: SettledInvalidation<TVariables>,
  options?: MutationErrorOptions & { gcTime?: number },
) {
  const client = useQueryClient();
  const { errorMessage, ...mutationOptions } = options ?? {};
  return useMutation({
    ...mutationOptions,
    meta: mutationMeta(errorMessage),
    mutationFn,
    onSettled: (_data, _error, variables) =>
      Array.isArray(invalidate)
        ? invalidateTargets(client, invalidate)
        : invalidate(client, variables),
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
