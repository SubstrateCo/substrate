import type { IssuedExternalKey } from "@substrate/contracts/external-assistants";

import { useState } from "react";

export function useIssuedKey(onIssue: (assistantId: string) => Promise<IssuedExternalKey>) {
  const [key, setKey] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function issue(assistantId: string) {
    setPending(true);
    setError(null);
    try {
      setKey((await onIssue(assistantId)).key);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error("Key not created."));
    }
    setPending(false);
  }

  return { key, pending, error, issue, clear: () => setKey(undefined) };
}
