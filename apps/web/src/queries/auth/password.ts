import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { authActionOptions } from "./action-options";
import { refreshSession } from "./session";
import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";

export function useChangePassword() {
  const client = useQueryClient();
  const router = useRouter();
  return useMutation({
    ...authActionOptions(async (input: { currentPassword: string; newPassword: string }) => {
      unwrap(await authClient.changePassword({ ...input, revokeOtherSessions: true }));
    }),
    onSuccess: async () => {
      // Refresh failures cannot turn an already changed password into a retry with the old one.
      await Promise.allSettled([refreshSession(client), router.invalidate()]);
    },
  });
}
