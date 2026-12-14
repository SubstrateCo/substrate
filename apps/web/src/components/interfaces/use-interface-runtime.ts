import type { JsonObject } from "@substrate/contracts/harness-runtime";
import { isInterfaceTool, isInterfaceWriteTool } from "@substrate/contracts/interfaces/calls";
import {
  applyScriptResult,
  interfaceState,
  interfaceToolInput,
} from "@substrate/contracts/interfaces/runtime";

import { useQueryClient } from "@tanstack/react-query";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";

import { callInterfaceTool, type InterfaceDetail } from "@/api/interfaces/requests";
import { interfaceFetch } from "@/lib/interfaces/fetch";
import { createScriptRunner } from "@/lib/interfaces/script-runner";
import { refreshAfterInterfaceWrite } from "@/queries/interfaces/tool-writes";
import { createStateStore, type ActionProvider } from "@json-render/react";

type ActionHandlers = NonNullable<ComponentProps<typeof ActionProvider>["handlers"]>;
type ActionParams = Parameters<ActionHandlers[string]>[0];

const pointer = (key: string) => `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

/**
 * Runs one interface version on this device: its state, its load script when it opens, and its
 * script actions. Tool calls go to the server as the signed-in viewer. Mount it once per version:
 * the state and the script runner belong to the version that was open when it mounted.
 */
export function useInterfaceRuntime(organizationId: string, detail: InterfaceDetail) {
  const client = useQueryClient();
  const [opened] = useState(detail);
  const [store] = useState(() => createStateStore(structuredClone(opened.definition.spec.state)));
  const [runner] = useState(() =>
    createScriptRunner({
      async tool(tool, input) {
        if (!isInterfaceTool(tool)) throw new Error(`substrate.${tool} is not available.`);
        const parsed = interfaceToolInput(input);
        if (!parsed.success) throw new Error(`substrate.${tool} takes one input object.`);
        const result = await callInterfaceTool({
          data: {
            organizationId,
            interfaceId: opened.entityId,
            version: opened.version,
            tool,
            input: parsed.data,
          },
        });
        if (isInterfaceWriteTool(tool)) await refreshAfterInterfaceWrite(client, organizationId);
        return interfaceState.parse(result);
      },
      fetch: (url, init) => interfaceFetch(opened.definition.network.hosts, url, init),
    }),
  );
  const run = useSyncExternalStore(runner.subscribe, runner.status);
  useEffect(() => {
    const sync = () => runner.setHidden(document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      runner.dispose();
    };
  }, [runner]);

  const execute = useCallback(
    async (source: string, params: JsonObject = {}) => {
      const outcome = await runner.run(source, interfaceState.parse(store.getSnapshot()), params);
      if (!outcome.ok) return;
      try {
        const changes = applyScriptResult({}, outcome.value);
        store.update(
          Object.fromEntries(
            Object.entries(changes).map(([name, value]) => [pointer(name), value]),
          ),
        );
      } catch (failure) {
        runner.fail(
          failure instanceof Error ? failure.message : "The script returned a bad value.",
        );
      }
    },
    [runner, store],
  );

  const load = opened.definition.scripts.load;
  const refresh = useCallback(async () => {
    if (load) await execute(load);
  }, [execute, load]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const actions = opened.definition.scripts.actions;
  const handlers = useMemo(
    () => ({
      refresh,
      ...Object.fromEntries(
        Object.entries(actions).map(([name, source]) => [
          name,
          (params: ActionParams) => execute(source, interfaceState.parse(params)),
        ]),
      ),
    }),
    [actions, execute, refresh],
  );

  return { store, handlers, run, refresh };
}
