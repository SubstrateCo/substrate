import {
  mcpOAuthRedirectUri,
  type McpCatalogAuth,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId, useState, type ReactNode } from "react";

import { matchesSearch } from "../device/configuration-sections";
import { ConnectionBadge } from "./connection-badge";
import { mcpErrorMessage } from "./connection-labels";
import { desktopCatalog } from "./desktop-catalog";
import { RedirectUri, SegmentedField, TextField } from "./form-fields";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SettingsNote } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { TextLink } from "@/components/ui/text-link";
import {
  catalogSetup,
  catalogSignsIn,
  emptyCatalogSetup,
  type CatalogSetupErrors,
  type CatalogSetupValues,
} from "@/lib/agents/mcp/catalog-setup";
import type { McpConnectionSave } from "@/lib/desktop/agents/mcp-connections";
import { cn } from "cn";
import { ArrowLeft, Check, Info, Plus } from "lucide-react";

const card =
  "flex h-full w-full min-w-0 items-start gap-3 rounded-lg border p-3 text-left transition-colors duration-100 motion-reduce:transition-none";

const methodLabels = {
  none: "Free",
  oauth: "Browser sign-in",
  "oauth-client": "Your OAuth app",
  token: "API key",
};

function PickerCard(props: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  description: string;
  trailing?: ReactNode;
  disabled?: boolean;
  dashed?: boolean;
  onClick: () => void;
}) {
  return (
    <li className="grid min-w-0 grid-cols-1">
      {/* oxlint-disable-next-line deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */}
      <Pressable focusShape="card" disabled={props.disabled} onClick={props.onClick}>
        <span
          className={cn(
            card,
            props.disabled ? "cursor-default bg-muted/40" : "hover:bg-row-hover",
            props.dashed && "border-dashed",
          )}
        >
          {props.icon}
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="font-medium wrap-anywhere">{props.title}</span>
              {props.subtitle && (
                <span className="text-xs text-muted-foreground">{props.subtitle}</span>
              )}
            </span>
            <span className="line-clamp-2 text-muted-foreground">{props.description}</span>
          </span>
          {props.trailing}
        </span>
      </Pressable>
    </li>
  );
}

function MethodFields(props: {
  id: string;
  entry: McpCatalogEntry;
  auth: McpCatalogAuth;
  values: CatalogSetupValues;
  errors?: CatalogSetupErrors;
  onChange: (change: Partial<CatalogSetupValues>) => void;
}) {
  const { id, entry, auth, values, errors, onChange } = props;
  if (auth.type === "none") return <p className="text-sm text-muted-foreground">{auth.limits}</p>;
  if (auth.type === "oauth") {
    return (
      <p className="text-sm text-muted-foreground">
        Substrate opens {entry.name} in your browser. Sign in there to connect your account.
      </p>
    );
  }
  if (auth.type === "token") {
    return (
      <TextField
        id={`${id}-token`}
        label={auth.label}
        type="password"
        required
        maxLength={20000}
        value={values.token}
        error={errors?.token}
        description={
          <>
            Substrate keeps it in this desktop’s vault.{" "}
            <TextLink href={auth.setupUrl}>Manage credentials</TextLink>
          </>
        }
        onChange={(token) => onChange({ token })}
      />
    );
  }
  return (
    <>
      <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-muted-foreground">
        <li>
          <TextLink href={auth.setupUrl}>Create an OAuth app</TextLink> for {entry.name}.
        </li>
        <li>Add this redirect URI to the app.</li>
        <li>
          Enter the app&apos;s client ID{auth.clientSecret === "required" ? " and secret" : ""}.
        </li>
      </ol>
      <RedirectUri id={`${id}-redirect`} uri={mcpOAuthRedirectUri()} />
      <TextField
        id={`${id}-client-id`}
        label="Client ID"
        required
        maxLength={500}
        value={values.clientId}
        error={errors?.clientId}
        onChange={(clientId) => onChange({ clientId })}
      />
      <TextField
        id={`${id}-client-secret`}
        label="Client secret"
        type="password"
        required={auth.clientSecret === "required"}
        placeholder={auth.clientSecret === "optional" ? "Optional" : undefined}
        maxLength={20000}
        value={values.clientSecret}
        error={errors?.clientSecret}
        onChange={(clientSecret) => onChange({ clientSecret })}
      />
    </>
  );
}

export function AddConnection(props: {
  addedCatalogIds: ReadonlySet<string>;
  logos?: Readonly<Record<string, string>>;
  saving: boolean;
  saveError: Error | null;
  onSave: (input: Omit<McpConnectionSave, "agentId">, name: string, signIn: boolean) => void;
  onResetSave: () => void;
  onCustom: () => void;
}) {
  const id = useId();
  const [entry, setEntry] = useState<McpCatalogEntry>();
  const [query, setQuery] = useState("");
  const form = useForm({
    defaultValues: { setup: emptyCatalogSetup() },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: ({ value }) => entry && catalogSetup(entry, value.setup).errors },
    onSubmit: ({ value }) => {
      const setup = entry && catalogSetup(entry, value.setup);
      if (!entry || !setup?.connection) return;
      const { signIn, ...input } = setup;
      props.onSave(input, entry.name, signIn);
    },
  });
  const values = useSelector(form.store, (state) => state.values.setup);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic);
  const change = (next: Partial<CatalogSetupValues>) =>
    form.setFieldValue("setup", (current) => ({ ...current, ...next }));
  const auth = entry && (entry.auth[values.method] ?? entry.auth[0]);
  const shown = desktopCatalog
    .filter((item) =>
      matchesSearch(query, item.name, item.publisher, item.description, item.category),
    )
    .sort(
      (a, b) => Number(props.addedCatalogIds.has(a.id)) - Number(props.addedCatalogIds.has(b.id)),
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{entry ? `Add ${entry.name}` : "Add a connection"}</DialogTitle>
        <DialogDescription>
          {entry
            ? "Choose how to connect. Keys and sign-ins stay on this desktop."
            : "Connect a supported service on this desktop. Choose which agents can use it separately."}
        </DialogDescription>
      </DialogHeader>
      {!entry && (
        <DialogBody>
          <div className="grid min-w-0 gap-4 pt-1">
            <Input
              type="search"
              aria-label="Search desktop connections"
              placeholder={`Search ${desktopCatalog.length} providers`}
              value={query}
              maxLength={120}
              onChange={(event) => setQuery(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Google Workspace is set up centrally in Personal or Workspace connections, not on this
              desktop.
            </p>
            <ul aria-label="MCP servers" className="grid min-w-0 gap-2 sm:grid-cols-2">
              {shown.map((item) => {
                const added = props.addedCatalogIds.has(item.id);
                return (
                  <PickerCard
                    key={item.id}
                    icon={
                      <ConnectionBadge
                        entry={item}
                        transport={item.transport}
                        icon={props.logos?.[item.id]}
                      />
                    }
                    title={item.name}
                    subtitle={item.publisher !== item.name ? item.publisher : undefined}
                    description={item.description}
                    trailing={added && <Check aria-label="Added" className="size-4" />}
                    disabled={added}
                    onClick={() => {
                      form.reset({ setup: emptyCatalogSetup() });
                      props.onResetSave();
                      setEntry(item);
                    }}
                  />
                );
              })}
              {shown.length === 0 && (
                <li className="text-center text-sm text-muted-foreground sm:col-span-2">
                  No servers match. Add it as a custom server.
                </li>
              )}
              <PickerCard
                icon={
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted text-muted-foreground"
                  >
                    <Plus className="size-4" />
                  </span>
                }
                title="Custom server"
                description="Connect any MCP server by URL or by a command on this desktop."
                dashed
                onClick={props.onCustom}
              />
            </ul>
          </div>
        </DialogBody>
      )}
      {entry && auth && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!props.saving) void form.handleSubmit();
          }}
        >
          <DialogBody>
            <FieldSet disabled={props.saving}>
              <div className="grid min-w-0 gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <ConnectionBadge
                    entry={entry}
                    transport={entry.transport}
                    icon={props.logos?.[entry.id]}
                    className="size-10"
                  />
                  <div className="grid min-w-0 gap-1">
                    <p className="text-sm text-muted-foreground">{entry.description}</p>
                    <p className="text-xs text-muted-foreground">
                      By {entry.publisher}. <TextLink href={entry.docsUrl}>Read the docs</TextLink>
                    </p>
                  </div>
                </div>
                {entry.note && <SettingsNote icon={<Info />}>{entry.note}</SettingsNote>}
                {entry.auth.length > 1 && (
                  <SegmentedField
                    legend="How to connect"
                    value={String(values.method)}
                    options={entry.auth.map((option, index) => ({
                      value: String(index),
                      label: option.type === "token" ? option.label : methodLabels[option.type],
                    }))}
                    onValueChange={(method) => change({ method: Number(method) })}
                  />
                )}
                <MethodFields
                  id={id}
                  entry={entry}
                  auth={auth}
                  values={values}
                  errors={errors}
                  onChange={change}
                />
              </div>
            </FieldSet>
            {props.saveError && (
              <FormMessage
                error={mcpErrorMessage(
                  props.saveError,
                  `We couldn't add ${entry.name}. Try again.`,
                )}
              />
            )}
          </DialogBody>
          <DialogFooter>
            <section className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={props.saving}
                onClick={() => {
                  props.onResetSave();
                  setEntry(undefined);
                }}
              >
                <ArrowLeft /> Back
              </Button>
              <PendingButton type="submit" pending={props.saving}>
                {catalogSignsIn(auth) ? "Add and sign in" : "Add"}
              </PendingButton>
            </section>
          </DialogFooter>
        </form>
      )}
    </>
  );
}
