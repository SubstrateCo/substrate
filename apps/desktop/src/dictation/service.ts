import type { DictationStatus } from "@substrate/contracts/desktop/dictation-ipc";

import { HexError, type HexClient, type HexRecording } from "./hex-client.ts";

type Operation = {
  id: string;
  client?: HexClient;
  recording?: HexRecording;
  heartbeat?: ReturnType<typeof setInterval>;
  renewing?: boolean;
};

export function createDictationService(options: {
  installed: () => Promise<boolean>;
  connect: () => Promise<HexClient>;
  preference: () => boolean | undefined;
  savePreference: (enabled: boolean) => void;
  changed: (status: DictationStatus) => void;
}) {
  let active: Operation | undefined;
  let status: DictationStatus = {
    installed: false,
    enabled: false,
    phase: "idle",
    operation: null,
    error: null,
  };
  function update(change: Partial<DictationStatus>) {
    status = { ...status, ...change };
    options.changed(status);
  }
  async function get() {
    const installed = await options.installed();
    update({ installed, enabled: installed && (options.preference() ?? true) });
    return status;
  }
  async function cancel(id?: string) {
    const current = active;
    if (!current || (id && current.id !== id)) return;
    active = undefined;
    clearInterval(current.heartbeat);
    update({ phase: "idle", operation: null });
    if (current.client && current.recording)
      await current.client.cancel(current.recording).catch(() => {});
    // A pending start checks ownership and cancels its eventual recording itself.
  }
  return {
    get,
    async setEnabled(this: void, enabled: boolean) {
      options.savePreference(enabled);
      if (!enabled) await cancel();
      return get();
    },
    async start(id: string) {
      if (active) throw new Error("Another editor is already using dictation.");
      const current: Operation = { id };
      active = current;
      update({ phase: "starting", operation: id, error: null });
      try {
        if (!(await get()).enabled) throw new HexError("Dictation is off or Hex is not installed.");
        if (active !== current) return;
        current.client = await options.connect();
        if (active !== current) return;
        current.recording = await current.client.start();
        if (active !== current) {
          await current.client.cancel(current.recording);
          return;
        }
        update({ phase: "recording" });
        current.heartbeat = setInterval(() => {
          if (current.renewing || !current.client || !current.recording) return;
          current.renewing = true;
          void current.client
            .heartbeat(current.recording)
            .catch(async () => {
              if (active !== current || status.phase !== "recording") return;
              await cancel(id);
              update({ error: "The connection to Hex was lost. Please try again." });
            })
            .finally(() => {
              current.renewing = false;
            });
        }, 3_000);
      } catch (error) {
        const message =
          error instanceof HexError
            ? error.message
            : "Could not start Hex dictation. Open Hex and check its setup.";
        if (active === current) {
          await cancel(id);
          update({ error: message });
        }
        throw new Error(message);
      }
    },
    async finish(id: string) {
      const current = active;
      if (!current || current.id !== id || status.phase !== "recording")
        throw new Error("This recording is no longer active.");
      if (!current.client || !current.recording)
        throw new Error("This recording is no longer active.");
      // Hex consumes the capture lease when finish starts; inference no longer accepts heartbeats.
      clearInterval(current.heartbeat);
      update({ phase: "transcribing" });
      try {
        const text = await current.client.finish(current.recording);
        if (active !== current) throw new HexError("Dictation was cancelled.");
        clearInterval(current.heartbeat);
        active = undefined;
        update({ phase: "idle", operation: null });
        return text;
      } catch (error) {
        if (active === current) await cancel(id);
        throw new Error(
          error instanceof HexError
            ? error.message
            : "Could not finish Hex dictation. Please try again.",
        );
      }
    },
    cancel,
  };
}
