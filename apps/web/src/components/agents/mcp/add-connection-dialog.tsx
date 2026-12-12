import {
  mcpCatalog,
  mcpCatalogCategories,
  mcpOAuthRedirectUri,
  type McpCatalogAuth,
  type McpCatalogCategory,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId, useState } from "react";

import { matchesSearch } from "../device/configuration-sections";
import { ConnectionBadge } from "./connection-badge";
import { mcpErrorMessage } from "./connection-labels";
import { RedirectUri, TextField } from "./form-fields";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { OptionSelect } from "@/components/forms/option-select";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SettingsNote } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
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

type CatalogCategory = McpCatalogCategory | "all";

const card =
  "flex h-full w-full min-w-0 items-start gap-3 rounded-lg border p-3 text-left transition-colors duration-100 motion-reduce:transition-none";

const methodLabels = {
  none: "Free",
  oauth: "Browser sign-in",
  "oauth-client": "Your OAuth app",
  token: "API key",
};

function CatalogCard({
  entry,
  logo,
  added,
  onSelect,
}: {
  entry: McpCatalogEntry;
  logo?: string;
  added: boolean;
  onSelect: () => void;
}) {
  const tags = [...new Set(entry.auth.map((auth) => methodLabels[auth.type]))];
  return (
    <li className="min-w-0">
      <Pressable
        className={cn(card, added ? "cursor-default bg-muted/40" : "hover:bg-row-hover")}
        disabled={added}
        onClick={onSelect}
      >
        <ConnectionBadge entry={entry} transport={entry.transport} icon={logo} />
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="font-medium wrap-anywhere">{entry.name}</span>
            {entry.publisher !== entry.name && (
              <span className="text-xs text-muted-foreground">{entry.publisher}</span>
            )}
          </span>
          <span className="line-clamp-2 text-muted-foreground">{entry.description}</span>
          <span className="flex flex-wrap gap-1 pt-0.5">
            {added ? (
              <Tag tone="success" size="sm" icon={<Check aria-hidden="true" className="size-3" />}>
                Added
              </Tag>
            ) : (
              tags.map((tag) => (
                <Tag key={tag} size="sm">
                  {tag}
                </Tag>
              ))
            )}
            {entry.preview && (
              <Tag tone="warning" size="sm">
                Preview
              </Tag>
            )}
          </span>
        </span>
      </Pressable>
    </li>
  );
}

function MethodFields({
  id,
  entry,
  auth,
  values,
  errors,
  onChange,
}: {
  id: string;
  entry: McpCatalogEntry;
  auth: McpCatalogAuth;
  values: CatalogSetupValues;
  errors?: CatalogSetupErrors;
  onChange: (change: Partial<CatalogSetupValues>) => void;
}) {
  switch (auth.type) {
    case "none":
      return <p className="text-sm text-muted-foreground">{auth.limits}</p>;
    case "oauth":
      return (
        <p className="text-sm text-muted-foreground">
          Substrate opens {entry.name} in your browser. Sign in there to connect your account.
        </p>
      );
    case "token":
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
              <TextLink href={auth.setupUrl}>Get a key</TextLink>
            </>
          }
          onChange={(token) => onChange({ token })}
        />
      );
    case "oauth-client":
      return (
        <>
          <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-muted-foreground">
            <li>
              <TextLink href={auth.setupUrl}>Create an OAuth app</TextLink> for {entry.name}.
            </li>
            <li>Add this redirect URI to the app.</li>
            <li>
              Enter the app&apos;s client ID
              {auth.clientSecret === "required" ? " and secret" : ""}.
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
}

export function AddConnection({
  addedCatalogIds,
  logos,
  saving,
  saveError,
  onSave,
  onResetSave,
  onCustom,
}: {
  addedCatalogIds: ReadonlySet<string>;
  /** Catalog logos as data URIs, by catalog ID. */
  logos?: Readonly<Record<string, string>>;
  saving: boolean;
  saveError: Error | null;
  onSave: (input: Omit<McpConnectionSave, "agentId">, name: string, signIn: boolean) => void;
  /** Clears the last save error. */
  onResetSave: () => void;
  onCustom: () => void;
}) {
  const id = useId();
  const [entry, setEntry] = useState<McpCatalogEntry>();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CatalogCategory>("all");
  const form = useForm({
    // The setup is one value: its fields send partial changes across the setup.
    defaultValues: { setup: emptyCatalogSetup() },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => entry && catalogSetup(entry, value.setup).errors,
    },
    onSubmit: ({ value }) => {
      const setup = entry && catalogSetup(entry, value.setup);
      if (!entry || !setup?.connection) return;
      const { signIn, ...input } = setup;
      onSave(input, entry.name, signIn);
    },
  });
  const values = useSelector(form.store, (state) => state.values.setup);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic);
  const change = (next: Partial<CatalogSetupValues>) =>
    form.setFieldValue("setup", (current) => ({ ...current, ...next }));
  const auth = entry && (entry.auth[values.method] ?? entry.auth[0]);
  const shown = mcpCatalog.filter(
    (item) =>
      (category === "all" || item.category === category) &&
      matchesSearch(query, item.name, item.publisher, item.description, item.category),
  );
  // Entries already on this desktop go last, so new choices come first.
  shown.sort((a, b) => Number(addedCatalogIds.has(a.id)) - Number(addedCatalogIds.has(b.id)));
  const categories: { value: CatalogCategory; label: string }[] = [
    { value: "all", label: "All categories" },
    ...mcpCatalogCategories.map((value) => ({ value, label: value })),
  ];
  return (
    <>
      <DialogHeader>
        <DialogTitle>{entry ? `Add ${entry.name}` : "Add a connection"}</DialogTitle>
        <DialogDescription>
          {entry
            ? "Choose how to connect. Keys and sign-ins stay on this desktop."
            : "Give this agent tools from a service you use. The connection stays on this desktop, and other agents here can use it too."}
        </DialogDescription>
      </DialogHeader>
      {!entry && (
        <DialogBody>
          <div className="grid min-w-0 gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="search"
                aria-label="Search MCP servers"
                placeholder={`Search ${mcpCatalog.length} servers`}
                className="min-w-0 flex-1 basis-48"
                value={query}
                maxLength={120}
                onChange={(event) => setQuery(event.target.value)}
              />
              <OptionSelect
                value={category}
                options={categories}
                onChange={setCategory}
                trigger={{ "aria-label": "Category", className: "max-w-full" }}
              />
            </div>
            <ul aria-label="MCP servers" className="grid min-w-0 gap-2 sm:grid-cols-2">
              {shown.map((item) => (
                <CatalogCard
                  key={item.id}
                  entry={item}
                  logo={logos?.[item.id]}
                  added={addedCatalogIds.has(item.id)}
                  onSelect={() => {
                    form.reset({ setup: emptyCatalogSetup() });
                    onResetSave();
                    setEntry(item);
                  }}
                />
              ))}
              {shown.length === 0 && (
                <li className="text-center text-sm text-muted-foreground sm:col-span-2">
                  No servers match. Add it as a custom server.
                </li>
              )}
              <li className="min-w-0">
                <Pressable
                  className={cn(card, "border-dashed hover:bg-row-hover")}
                  onClick={onCustom}
                >
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted text-muted-foreground"
                  >
                    <Plus className="size-4" />
                  </span>
                  <span className="grid min-w-0 flex-1 gap-1">
                    <span className="font-medium">Custom server</span>
                    <span className="text-muted-foreground">
                      Connect any MCP server by URL or by a command on this desktop.
                    </span>
                  </span>
                </Pressable>
              </li>
            </ul>
          </div>
        </DialogBody>
      )}
      {entry && auth && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving) void form.handleSubmit();
          }}
        >
          <DialogBody>
            <FieldSet disabled={saving} className="min-w-0">
              <div className="grid min-w-0 gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <ConnectionBadge
                    entry={entry}
                    transport={entry.transport}
                    icon={logos?.[entry.id]}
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
                  <FieldSet className="min-w-0">
                    <FieldLegend variant="label">How to connect</FieldLegend>
                    <div className="max-w-full overflow-x-auto">
                      <SegmentedControl
                        aria-label="How to connect"
                        value={String(values.method)}
                        options={entry.auth.map((option, index) => ({
                          value: String(index),
                          label: option.type === "token" ? option.label : methodLabels[option.type],
                        }))}
                        onValueChange={(method) => change({ method: Number(method) })}
                      />
                    </div>
                  </FieldSet>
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
            {saveError && (
              <FormMessage
                error={mcpErrorMessage(saveError, `We couldn't add ${entry.name}. Try again.`)}
              />
            )}
          </DialogBody>
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                onResetSave();
                setEntry(undefined);
              }}
            >
              <ArrowLeft />
              Back
            </Button>
            <PendingButton type="submit" pending={saving}>
              {catalogSignsIn(auth) ? "Add and sign in" : "Add"}
            </PendingButton>
          </DialogFooter>
        </form>
      )}
    </>
  );
}
