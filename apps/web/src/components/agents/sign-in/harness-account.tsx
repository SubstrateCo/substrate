import { harnessLabel } from "@substrate/contracts/agents/presentation/harness-meta";
import type { HarnessAuthMethod, HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { SignInDialog } from "./sign-in-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { SettingsNote } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import {
  harnessSignInQueryOptions,
  useHarnessSignInMutations,
} from "@/queries/agents/harness/sign-in";
import { ChevronDown, LogIn, LogOut } from "lucide-react";
import { toast } from "sonner";

export type StartSignIn = (harness: HarnessKind, method: HarnessAuthMethod) => void;

type ActiveSignIn = { harness: HarnessKind; method: HarnessAuthMethod; loginId?: string };

function SignInButton({
  label,
  methods,
  disabled,
  size = "xs",
  variant = "outline",
  onSignIn,
}: {
  label: string;
  methods: HarnessAuthMethod[];
  disabled?: boolean;
  size?: "xs" | "sm";
  variant?: "outline" | "default";
  onSignIn: (method: HarnessAuthMethod) => void;
}) {
  const [only] = methods;
  if (methods.length === 1)
    return (
      <Button
        type="button"
        size={size}
        variant={variant}
        className="w-fit"
        disabled={disabled}
        onClick={() => onSignIn(only)}
      >
        <LogIn aria-hidden="true" />
        Connect {label}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size={size} variant={variant} className="w-fit" disabled={disabled}>
          <LogIn aria-hidden="true" />
          Connect {label}
          <ChevronDown aria-hidden="true" data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {methods.map((method) => (
          <DropdownMenuItem key={method.id} onSelect={() => onSignIn(method)}>
            {method.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PickerSignIn({
  label,
  methods,
  onSignIn,
}: {
  label: string;
  methods: HarnessAuthMethod[];
  onSignIn?: (method: HarnessAuthMethod) => void;
}) {
  return (
    <div className="grid gap-3 p-4">
      <div className="flex items-start gap-3">
        <LogIn aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="grid min-w-0 gap-1">
          <p className="text-sm font-medium">Connect your {label} account</p>
          <p className="text-xs text-muted-foreground">Its models appear here once connected.</p>
        </div>
      </div>
      {onSignIn && methods.length > 0 ? (
        <div className="pl-7">
          <SignInButton
            label={label}
            methods={methods}
            size="sm"
            variant="default"
            onSignIn={onSignIn}
          />
        </div>
      ) : (
        <p className="pl-7 text-xs text-muted-foreground">
          Sign in with the {label} CLI, then refresh.
        </p>
      )}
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
  children: (signIn: StartSignIn | undefined) => ReactNode;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = !!harnessBridge();
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, agentId),
    enabled: desktop,
  });
  const client = useQueryClient();
  const { start, send, cancel, signOut, refreshCatalogs } = useHarnessSignInMutations(
    userId,
    organizationId,
  );
  const [active, setActive] = useState<ActiveSignIn>();
  const progressOptions = harnessSignInQueryOptions(userId, organizationId, active?.loginId, () =>
    client.getQueryData(progressOptions.queryKey),
  );
  const progress = useQuery({ ...progressOptions, enabled: desktop && !!active?.loginId });
  const status = progress.data?.status;
  const activeLabel = active ? harnessLabel(active.harness) : "";
  const open = !!active && status !== "succeeded";
  const succeededLoginId = status === "succeeded" ? active?.loginId : undefined;
  const announceSuccess = useEffectEvent(() => {
    void refreshCatalogs();
    toast.success(`${activeLabel} account connected`);
  });
  useEffect(() => {
    if (succeededLoginId) announceSuccess();
  }, [succeededLoginId]);
  const [signingOut, setSigningOut] = useState(false);
  const label = harnessLabel(harness);
  const auth = desktop ? catalog.data?.auth : undefined;
  const busy = open || signOut.isPending;

  function begin(nextHarness: HarnessKind, method: HarnessAuthMethod) {
    send.reset();
    cancel.reset();
    setActive({ harness: nextHarness, method });
    start.mutate(
      { harness: nextHarness, methodId: method.id },
      {
        onSuccess: (state) =>
          setActive((current) =>
            current?.method.id === method.id ? { ...current, loginId: state.loginId } : current,
          ),
      },
    );
  }

  let account: ReactNode = null;
  if (auth && catalog.data?.status === "ready")
    account = (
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
    );
  else if (auth && catalog.data?.status === "sign-in")
    account = (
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
            <p>Sign in with the {label} CLI, then refresh.</p>
          )}
        </div>
      </SettingsNote>
    );

  return (
    <>
      {children(desktop ? begin : undefined)}
      {account}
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
            if (active.loginId) cancel.mutate(active.loginId);
            setActive(undefined);
            start.reset();
          }}
          onRetry={() => begin(active.harness, active.method)}
          onClose={() => {
            setActive(undefined);
            start.reset();
          }}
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
