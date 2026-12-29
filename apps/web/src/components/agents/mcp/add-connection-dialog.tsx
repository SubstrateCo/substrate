import {
  mcpOAuthRedirectUri,
  type McpCatalogAuth,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId, useState } from "react";

import { CatalogPicker } from "./catalog-picker";
import { ConnectionBadge } from "./connection-badge";
import { mcpErrorMessage } from "./connection-labels";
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
import { TextLink } from "@/components/ui/text-link";
import {
  catalogSetup,
  catalogSignsIn,
  emptyCatalogSetup,
  type CatalogSetupErrors,
  type CatalogSetupValues,
} from "@/lib/agents/mcp/catalog-setup";
import type { McpConnectionSave } from "@/lib/desktop/agents/mcp-connections";
import { ArrowLeft, Info } from "lucide-react";

const methodLabels = {
  none: "Free",
  oauth: "Browser sign-in",
  "oauth-client": "Your OAuth app",
  token: "API key",
};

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
}) {
  const id = useId();
  const [entry, setEntry] = useState<McpCatalogEntry>();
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
  if (!entry) {
    return (
      <CatalogPicker
        scope="desktop"
        logos={props.logos}
        added={props.addedCatalogIds}
        onSelect={(item) => {
          form.reset({ setup: emptyCatalogSetup() });
          props.onResetSave();
          setEntry(item);
        }}
      />
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add {entry.name}</DialogTitle>
        <DialogDescription>
          Choose how to connect. Keys and sign-ins stay on this desktop.
        </DialogDescription>
      </DialogHeader>
      {auth && (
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
