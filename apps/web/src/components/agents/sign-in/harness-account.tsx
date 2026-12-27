import type { HarnessAuthMethod, HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { SignInDialog } from "./sign-in-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { SettingsNote } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import {
  harnessSignInQueryOptions,
  useHarnessSignInMutations,
} from "@/queries/agents/harness/sign-in";
import { useHarnessRecheck } from "@/queries/agents/harness/status";
import { useHarnessTarget } from "@/queries/device/harness";
import { ChevronDown, LogIn, LogOut } from "lucide-react";
import { toast } from "sonner";

type StartSignIn = (harness: HarnessKind, method: HarnessAuthMethod) => void;

type ActiveSignIn = {
  harness: HarnessKind;
  method: HarnessAuthMethod;
  attempt: AbortController;
  loginId?: string;
  deviceId?: string;
};

function SignInButton({
  label,
  methods,
  disabled,
  onSignIn,
}: {
  label: string;
  methods: HarnessAuthMethod[];
  disabled: boolean;
  onSignIn: (method: HarnessAuthMethod) => void;
}) {
  const single = methods.length === 1 ? methods[0] : undefined;
  const button = (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={disabled}
      onClick={single ? () => onSignIn(single) : undefined}
    >
      <LogIn aria-hidden="true" />
      Connect {label}
      {!single && <ChevronDown aria-hidden="true" data-icon="inline-end" />}
    </Button>
  );
  return (
    <div className="flex w-fit shrink-0">
      {single ? (
        button
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {methods.map((method) => (
              <DropdownMenuItem key={method.id} onSelect={() => onSignIn(method)}>
                {method.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function PickerSignIn({ label }: { label: string }) {
  return (
    <div className="grid gap-3 p-4">
      <div className="flex items-start gap-3">
        <LogIn aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="grid min-w-0 gap-1">
          <p className="text-sm font-medium">Connect your {label} account</p>
          <p className="text-xs text-muted-foreground">Its models appear here once connected.</p>
        </div>
      </div>
      <p className="pl-7 text-xs text-muted-foreground">
        Sign in with the {label} CLI, then refresh.
      </p>
    </div>
  );
}

export function HarnessAccount({
  agentId,
  harness,
  children,
}: {
  agentId?: string;
  harness: HarnessKind;
  children: ReactNode;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useHarnessTarget(organizationId, agentId);
  const desktop = target.available;
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, agentId, target.deviceId),
    enabled: desktop,
  });
  const client = useQueryClient();
  const [active, setActive] = useState<ActiveSignIn>();
  const activeDeviceId = active ? active.deviceId : target.deviceId;
  const { start, send, cancel, signOut } = useHarnessSignInMutations(
    userId,
    organizationId,
    activeDeviceId,
  );
  const recheck = useHarnessRecheck(userId, organizationId, activeDeviceId);
  const [signingOut, setSigningOut] = useState(false);
  const progressOptions = harnessSignInQueryOptions(
    userId,
    organizationId,
    active?.loginId,
    () => client.getQueryData(progressOptions.queryKey),
    activeDeviceId,
  );
  const progress = useQuery({ ...progressOptions, enabled: desktop && !!active?.loginId });
  const status = progress.data?.status;
  const activeLabel = active ? harnessLabel(active.harness) : "";
  const open = !!active && status !== "succeeded";
  const succeededLoginId = status === "succeeded" ? active?.loginId : undefined;
  const announceSuccess = useEffectEvent(() => {
    recheck.mutate();
    toast.success(`${activeLabel} account connected`);
  });
  useEffect(() => {
    if (succeededLoginId) announceSuccess();
  }, [succeededLoginId]);

  const label = harnessLabel(harness);
  const auth = desktop ? catalog.data?.auth : undefined;
  const busy = open || signOut.isPending;
  const close = () => {
    setActive(undefined);
    start.reset();
  };
  const begin: StartSignIn = (nextHarness, method) => {
    send.reset();
    cancel.reset();
    const attempt = new AbortController();
    setActive({ harness: nextHarness, method, attempt, deviceId: target.deviceId });
    // Mutation observer callbacks are dropped when Cancel resets the pending mutation.
    void start
      .mutateAsync({ harness: nextHarness, methodId: method.id })
      .then((state) => {
        if (attempt.signal.aborted) {
          cancel.mutate(state.loginId);
        } else {
          setActive((current) =>
            current?.attempt === attempt ? { ...current, loginId: state.loginId } : current,
          );
        }
      })
      .catch(() => {});
  };

  const cliSignIn =
    harness === "antigravity" ? (
      <p>
        Run <code>agy acp --login</code> in a terminal on this desktop, then refresh.
      </p>
    ) : (
      <p>Sign in with the {label} CLI, then refresh.</p>
    );

  return (
    <>
      {children}
      {auth && catalog.data?.status === "ready" && (
        <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="grid min-w-0 gap-1">
            <span>{label} account connected</span>
            {auth.accounts?.map((item, index) => (
              <Item key={index} size="xs">
                <ItemContent>
                  <ItemTitle>
                    {item.label}
                    {item.active ? " · Active" : ""}
                  </ItemTitle>
                  <ItemDescription>
                    {[item.name, item.email, item.organization, item.description]
                      .filter(Boolean)
                      .join(" · ")}
                  </ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </div>
          {auth.signOut && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy}
              onClick={() => setSigningOut(true)}
            >
              <LogOut aria-hidden="true" />
              Disconnect
            </Button>
          )}
        </div>
      )}
      {auth && catalog.data?.status === "sign-in" && (
        <SettingsNote>
          <div className="grid gap-2">
            <p>Connect your {label} account so this agent can run.</p>
            {auth.methods.length > 0 ? (
              <SignInButton
                label={label}
                methods={auth.methods}
                disabled={busy}
                onSignIn={(method) => begin(harness, method)}
              />
            ) : (
              cliSignIn
            )}
          </div>
        </SettingsNote>
      )}
      {active && open && (
        <SignInDialog
          label={activeLabel}
          state={{
            type: active.method.type,
            status: start.isError || progress.isError ? "failed" : (status ?? "starting"),
            output: progress.data?.output ?? "",
            verification: progress.data?.verification,
          }}
          error={start.error ?? progress.error ?? send.error}
          sending={send.isPending}
          onSend={async (text) => {
            if (active.loginId) await send.mutateAsync({ loginId: active.loginId, text });
          }}
          onCancel={() => {
            active.attempt.abort();
            if (active.loginId) cancel.mutate(active.loginId);
            close();
          }}
          onRetry={() => begin(active.harness, active.method)}
          onClose={close}
        />
      )}
      {signingOut && (
        <ConfirmDialog
          title={`Disconnect ${label}?`}
          description={`Agents on this desktop that use ${label} stop working until you connect it again.`}
          confirmLabel={`Disconnect ${label}`}
          errorDescription={`Couldn’t disconnect ${label}. Try again.`}
          destructive
          pending={signOut.isPending}
          error={signOut.error}
          onConfirm={() =>
            signOut.mutate(harness, {
              onSuccess: () => {
                toast.success(`${label} disconnected`);
                setSigningOut(false);
              },
            })
          }
          onClose={() => {
            setSigningOut(false);
            signOut.reset();
          }}
        />
      )}
    </>
  );
}
