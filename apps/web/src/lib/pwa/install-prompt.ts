interface InstallPromptEvent {
  preventDefault(): void;
  prompt(): Promise<void>;
}

/** Keep installation checks and the one-use browser prompt in the same state. */
export function createInstallPrompt(readInstalled: () => Promise<boolean | undefined>) {
  let deferred: InstallPromptEvent | null = null;
  let installed = false;
  let checking = true;
  let revision = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const getSnapshot = () => deferred !== null && !installed && !checking;
  return {
    getSnapshot,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    capture(event: InstallPromptEvent) {
      // Only our install action opens the dialog, after checking for an existing install.
      event.preventDefault();
      if (!installed) deferred = event;
      changed();
    },
    markInstalled() {
      revision++;
      installed = true;
      checking = false;
      deferred = null;
      changed();
    },
    async refresh() {
      const current = ++revision;
      checking = true;
      changed();
      const found = await readInstalled().catch(() => undefined);
      if (current !== revision) return;
      installed = found ?? installed;
      checking = false;
      if (installed) deferred = null;
      changed();
    },
    async prompt(this: void) {
      if (!getSnapshot()) return;
      const event = deferred;
      deferred = null;
      changed();
      await event?.prompt();
    },
  };
}
