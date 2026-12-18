import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";
import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";

import { useRef } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import type { FilterOption } from "@/components/filters";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  homedAgentsOptions,
  localWorkEnabled,
  turnRunsOptions,
} from "@/queries/agent-work/bridge/local";
import { useDiscardItem, useResendItem, useStop } from "@/queries/agent-work/mutations";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";

export const toastError = (fallback: string) => (error: Error) => {
  toast.error(actionErrorMessage(error, fallback));
};

export const optionField = <Id extends string>(
  id: Id,
  label: string,
  icon: LucideIcon,
  options: readonly FilterOption[],
) => ({
  id,
  label,
  icon,
  kind: "option" as const,
  operators: ["is" as const],
  options: [...options],
});

export function useStopTurn(userId: string, organizationId: string, turn?: AgentWorkTurnView) {
  const stop = useStop(userId, organizationId);
  const live = !!turn && liveTurnStatuses.includes(turn.status);
  return {
    onStop:
      live && turn.status !== "stopping"
        ? () => stop.mutate(turn.id, { onError: toastError("We couldn’t stop this work.") })
        : undefined,
    stopping: stop.isPending || turn?.status === "stopping",
  };
}

export function useLocalTranscript(
  userId: string,
  organizationId: string,
  turn?: AgentWorkTurnView,
) {
  const enabled = localWorkEnabled(userId) && !!turn?.placeVisible;
  const homed = useQuery({ ...homedAgentsOptions(userId, organizationId), enabled });
  const home = homed.data?.some((agent) => agent.userAgentId === turn?.userAgentId);
  const runs = useQuery({
    ...turnRunsOptions(userId, organizationId, turn?.id ?? ""),
    enabled: enabled && !home && !homed.isPending,
  });
  if (!turn) return undefined;
  if (!enabled) return false;
  if (home || runs.data?.length) return true;
  if (homed.isPending || runs.isPending) return undefined;
  return false;
}

export function useUncertainItemActions(itemId: string) {
  const { userId, organizationId } = useWorkspaceScope();
  const resend = useResendItem(userId, organizationId);
  const discard = useDiscardItem(userId, organizationId);
  return {
    resolving: resend.isPending || discard.isPending,
    uncertain: {
      onResend: () =>
        resend.mutate(itemId, { onError: toastError("We couldn’t resend the message.") }),
      onDiscard: () =>
        discard.mutate(itemId, { onError: toastError("We couldn’t discard the message.") }),
    },
  };
}

type Resettable = { reset: () => void; error: Error | null; isPending: boolean };

export function useAutomationCrud<T extends { id: string }>(
  actions: {
    create: Resettable;
    update: Resettable;
    remove: Resettable & { mutate: (id: string, opts: { onSuccess: () => void }) => void };
  },
  noun: string,
  onCloseExtra?: () => void,
) {
  const region = useRef<HTMLDivElement>(null);
  const editor = useStateDialog<string>(region);
  const deletion = useStateDialog<T>(region);
  const lower = noun.toLowerCase();
  const close = () => {
    editor.close();
    actions.create.reset();
    actions.update.reset();
    onCloseExtra?.();
  };
  const onSaved = (verb: string) => () => {
    toast.success(`${noun} ${verb}.`);
    close();
  };
  const saveError = actions.create.error ?? actions.update.error;
  return {
    region,
    editor,
    deletion,
    close,
    onSaved,
    pending: actions.create.isPending || actions.update.isPending,
    saveError:
      saveError && actionErrorMessage(saveError, `We couldn’t save this ${lower}. Try again.`),
    deleteDialogProps: (item: T, title: string, description: string, successMessage: string) => ({
      title,
      description,
      confirmLabel: `Delete ${lower}`,
      destructive: true as const,
      pending: actions.remove.isPending,
      error: actions.remove.error,
      errorDescription: `We couldn’t delete this ${lower}. Try again.`,
      onConfirm: () =>
        actions.remove.mutate(item.id, {
          onSuccess: () => {
            toast.success(successMessage);
            deletion.close();
          },
        }),
      onClose: () => {
        deletion.close();
        actions.remove.reset();
      },
      onRestoreFocus: deletion.restoreFocus,
    }),
  };
}

export function useAgentsSearch() {
  const search = useSearch({ from: "/_authenticated/_frame/_workspace/agents" });
  const navigate = useNavigate({ from: "/agents" });
  const setSearch = (next: Partial<typeof search>) =>
    void navigate({
      to: "/agents",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  return [search, setSearch] as const;
}
