export type IncomingCall = {
  id: string;
  expiresAt: number;
};

export function createIncomingCallAlert(options: {
  read(input: { organizationId: string; ringId: string }): Promise<IncomingCall | null>;
  show(call: IncomingCall): () => void;
  now?: () => number;
}) {
  let revision = 0;
  let call: IncomingCall | null = null;
  let dismiss: (() => void) | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const now = options.now ?? Date.now;
  function clear() {
    revision++;
    call = null;
    dismiss?.();
    dismiss = undefined;
    clearTimeout(expiry);
  }
  return {
    clear,
    notify() {
      if (call && call.expiresAt > now() && !dismiss) dismiss = options.show(call);
    },
    async set(input: { organizationId: string; ringId: string } | null) {
      clear();
      if (!input) return;
      const request = revision;
      const next = await options.read(input);
      if (request !== revision || !next || next.expiresAt <= now()) return;
      call = next;
      expiry = setTimeout(clear, next.expiresAt - now());
      return true;
    },
  };
}
