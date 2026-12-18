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

export function useInvalidatingMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  invalidate: SuccessInvalidation<TData, TVariables>,
) {
  const client = useQueryClient();
  return useMutation({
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
  options?: { gcTime?: number },
) {
  const client = useQueryClient();
  return useMutation({
    ...options,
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
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
    },
  });
}
