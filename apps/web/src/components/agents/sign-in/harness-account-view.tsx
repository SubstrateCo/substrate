import type { HarnessAuthAccount, HarnessAuthMethod } from "@substrate/contracts/harness-runtime";

import { SettingsNote } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { ChevronDown, LogIn, LogOut } from "lucide-react";

export type HarnessAccountState =
  | { kind: "hidden" }
  | { kind: "sign-in"; methods: HarnessAuthMethod[] }
  | { kind: "signed-in"; signOut: boolean; accounts?: HarnessAuthAccount[] };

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

export function HarnessAccountView({
  label,
  state,
  busy,
  onSignIn,
  onSignOut,
}: {
  label: string;
  state: HarnessAccountState;
  busy: boolean;
  onSignIn: (method: HarnessAuthMethod) => void;
  onSignOut: () => void;
}) {
  if (state.kind === "hidden") return null;
  if (state.kind === "signed-in")
    return (
      <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="grid min-w-0 gap-1">
          <span>{label} account connected</span>
          {state.accounts?.map((account, index) => (
            <Item key={index} size="xs">
              <ItemContent>
                <ItemTitle>
                  {account.label}
                  {account.active ? " · Active" : ""}
                </ItemTitle>
                <ItemDescription>
                  {[account.name, account.email, account.organization, account.description]
                    .filter(Boolean)
                    .join(" · ")}
                </ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </div>
        {state.signOut && (
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onSignOut}>
            <LogOut aria-hidden="true" />
            Disconnect
          </Button>
        )}
      </div>
    );
  return (
    <SettingsNote>
      <div className="grid gap-2">
        <p>Connect your {label} account so this agent can run.</p>
        {state.methods.length > 0 ? (
          <SignInButton label={label} methods={state.methods} disabled={busy} onSignIn={onSignIn} />
        ) : (
          <p>Sign in with the {label} CLI, then refresh.</p>
        )}
      </div>
    </SettingsNote>
  );
}
