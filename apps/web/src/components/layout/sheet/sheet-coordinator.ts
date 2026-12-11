type SheetEntry = { label: string; transient: boolean; dismiss: () => void };
export type SheetState = { active?: string; returnLabel?: string };

export function createSheetCoordinator(confirm: () => Promise<boolean>) {
  const entries = new Map<string, SheetEntry>();
  const listeners = new Set<() => void>();
  let state: SheetState = {};
  let revision = 0;
  let location: string | undefined;
  let aside: { label: string } | undefined;
  const pending = new Map<string, { request: number; entry: SheetEntry }>();
  const publish = () => {
    const active = [...entries].at(-1);
    state = {
      active: active?.[0],
      returnLabel: active?.[1].transient
        ? ([...entries.values()].findLast((entry) => !entry.transient)?.label ?? aside?.label)
        : undefined,
    };
    listeners.forEach((listener) => listener());
  };
  const dismissTransient = () => {
    for (const [id, entry] of entries) {
      if (!entry.transient) continue;
      entries.delete(id);
      entry.dismiss();
    }
  };
  return {
    snapshot: () => state,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async open(id: string, entry: SheetEntry) {
      const request = ++revision;
      pending.set(id, { request, entry });
      const allowed = !entry.transient || !entries.size || (await confirm());
      if (pending.get(id)?.request !== request) return;
      pending.delete(id);
      if (!allowed || request !== revision) {
        if (entry.transient) entry.dismiss();
        return;
      }
      dismissTransient();
      entries.delete(id);
      entries.set(id, entry);
      publish();
    },
    remove(id: string) {
      pending.delete(id);
      if (!entries.delete(id)) return;
      publish();
    },
    registerAside(label: string) {
      const current = { label };
      aside = current;
      publish();
      return () => {
        if (aside !== current) return;
        aside = undefined;
        publish();
      };
    },
    navigate(href?: string) {
      if (href !== undefined && location === href) return;
      location = href;
      revision++;
      for (const { entry } of pending.values()) if (entry.transient) entry.dismiss();
      pending.clear();
      dismissTransient();
      publish();
    },
  };
}
