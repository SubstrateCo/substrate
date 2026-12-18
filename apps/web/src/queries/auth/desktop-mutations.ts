import { useMutation } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { authActionLifetime, authActionOptions } from "./action-options";
import { requestDesktopSignIn } from "./desktop-sign-in";
import { authClient } from "@/api/auth/client";
import "@/lib/desktop/bridges";
import type { ElectronAuthorization } from "@/lib/desktop/authorization-query";

export function useDesktopSignIn() {
  const pending = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  const signInOptions = {
    ...authActionLifetime,
    mutationFn: async () => {
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      setOpening(true);
      const finishOpening = () => {
        if (pending.current === controller && !controller.signal.aborted) setOpening(false);
      };
      await requestDesktopSignIn(
        {
          requestAuth: window.requestAuth!,
          onAuthenticated: window.onAuthenticated!,
          onAuthError: window.onAuthError!,
        },
        controller.signal,
        finishOpening,
      ).finally(finishOpening);
    },
  };
  const mutation = useMutation(signInOptions);
  return { ...mutation, opening };
}

export function useElectronTransfer() {
  return useMutation(
    authActionOptions(async (query: ElectronAuthorization | undefined) => {
      if (!query) throw new Error("Open sign-in from Substrate to try again.");
      const result = await authClient.electron.transferUser({ fetchOptions: { query } });
      if (result.error) throw new Error("Could not return to Substrate. Please try again.");
    }),
  );
}

export function ensureElectronRedirect(timeout = 300_000) {
  const id = authClient.ensureElectronRedirect({ timeout });
  return () => clearInterval(id);
}
