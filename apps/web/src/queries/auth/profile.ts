import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export function useUpdateProfileName() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (name: string) => unwrap(await authClient.updateUser({ name })),
    onSuccess: async () => {
      await invalidateProfile(queryClient);
      await router.invalidate();
    },
  });
}

export function invalidateProfile(client: QueryClient) {
  return invalidateTargets(client, [{ queryKey: queryKeys.session }]);
}
