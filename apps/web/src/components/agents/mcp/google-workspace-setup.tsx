import type { ManagedConnection } from "@substrate/contracts/mcp-connections";
import {
  googleConsent,
  googleWorkspaceConnection,
  googleWorkspacePolicy,
  googleWorkspaceProducts,
  googleWorkspaceServices,
  type GoogleSelection,
  type GoogleWorkspaceService,
} from "@substrate/contracts/mcp-connections/google";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { signInPollInterval, useFormFields } from "./connection-labels";
import { ManagedOAuthCallback, SegmentedField, TextField } from "./form-fields";
import { ManagedSignIn } from "./managed-sign-in";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { managedMcpOptions, useGoogleMcpSetup } from "@/queries/agents/managed-mcp";
import { ArrowLeft, Eye, Pencil } from "lucide-react";

const apps = {
  drive: ["Drive", "Read, create, copy and edit files and comments"],
  gmail: ["Gmail", "Read, draft, send, forward, label and trash mail"],
  calendar: ["Calendar", "Read, create, change, respond to and delete events"],
  sheets: ["Sheets", "Read, edit, copy and clear spreadsheet data"],
  docs: ["Docs", "Read and edit documents"],
  slides: ["Slides", "Read and edit presentations"],
  tasks: ["Tasks", "Read, create, edit, complete and delete tasks"],
  chat: ["Chat", "Read and send messages and add reactions"],
  people: ["People", "Search contacts (read only)"],
} as const;

function enableUrl(services: GoogleWorkspaceService[]) {
  const apis = services.flatMap((service) => {
    const mcp = new URL(googleWorkspaceProducts[service].endpoint).hostname;
    if (service === "people" || service === "tasks") return [mcp];
    return [mcp, `${service === "calendar" ? "calendar-json" : service}.googleapis.com`];
  });
  return `https://console.cloud.google.com/flows/enableapi?apiid=${apis.join(",")}`;
}

function clientErrors({
  clientId,
  secret,
}: {
  clientId: string;
  secret: string;
}): Record<string, string> | undefined {
  const id = clientId.trim();
  if (!id || id.length > 500) return { clientId: "Enter your Google OAuth client ID." };
  if (!secret.trim() || secret.length > 16384 || /[\r\n]/.test(secret))
    return { secret: "Enter your Google OAuth client secret." };
}

function workspaceExpansion(limit: GoogleSelection | undefined, selection: GoogleSelection) {
  if (!limit || !selection.services.length) return false;
  const published = googleWorkspacePolicy(limit).tools;
  const requested = googleWorkspacePolicy(selection).tools;
  const allowed = new Set(published);
  if (requested.every((tool) => allowed.has(tool))) return false;
  const selected = new Set(requested);
  return published.every((tool) => selected.has(tool)) ? "expand" : "invalid";
}

export function GoogleWorkspaceSetup({
  connection,
  tier,
  onClose,
  onComplete,
}: {
  connection?: ManagedConnection;
  tier: ManagedConnection["tier"];
  onClose: () => void;
  onComplete?: (id: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const { create, google } = useGoogleMcpSetup(userId, organizationId);
  const [initial] = useState(connection);
  const account = initial?.googleAccount;
  const limit = initial?.googleLimit;
  const [services, setServices] = useState<GoogleWorkspaceService[]>(
    account?.services ?? limit?.services ?? [...googleWorkspaceServices],
  );
  const [access, setAccess] = useState<GoogleSelection["access"]>(account?.access ?? "read");
  const steps: ("apps" | "client" | "review")[] = initial
    ? ["apps", "review"]
    : ["apps", "client", "review"];
  const [step, setStep] = useState<(typeof steps)[number] | "browser">("apps");
  const [id, setId] = useState(initial?.id);
  const [opened, setOpened] = useState<number>();
  const [confirmed, setConfirmed] = useState(false);
  const f = useFormFields({ clientId: "", secret: "", alias: account?.alias ?? "" });
  const revision = initial?.googleRevision ?? 1;
  const list = useQuery({
    ...managedMcpOptions(userId, organizationId),
    enabled: !!opened,
    refetchInterval: (query) => {
      const current = query.state.data?.connections.find((item) => item.id === id);
      return (current?.googleAccount?.revision ?? 0) < revision
        ? signInPollInterval(opened)
        : false;
    },
  });
  const saved = list.data?.connections.find((item) => item.id === id);
  const shared = tier === "workspace";
  const restricted = initial && !initial.canManage ? limit : undefined;
  const writable = services.some((service) => googleWorkspaceProducts[service].writes.length);
  const level = writable ? access : "read";
  const selected = googleWorkspaceServices.filter((service) => services.includes(service));
  const selection: GoogleSelection = { services: selected, access: level };
  const expansion = shared && initial?.canManage && workspaceExpansion(limit, selection);
  const invalidExpansion = expansion === "invalid";
  const attached = !!initial?.agentIds.length;
  const pending = create.isPending || google.isPending;
  const title = account ? "Manage Google access" : "Add Google account";
  const consent = {
    ...selection,
    alias: f.values.alias.trim(),
    revision,
    confirmExpansion: confirmed,
  };
  const request = (connectionId: string) => {
    google.mutate({ id: connectionId, consent }, { onSuccess: () => setStep("browser") });
  };
  if (initial && !limit)
    return (
      <ConfirmDialog
        title="Google setup required"
        description={
          initial.canManage
            ? "Delete this connection and add Google Workspace again to verify your account."
            : "Ask a workspace manager to replace this Google connection."
        }
        confirmLabel="Close"
        onConfirm={onClose}
        onClose={onClose}
      />
    );
  if (step === "browser") {
    if (saved?.connected && saved.googleAccount && saved.googleAccount.revision >= revision)
      return (
        <ConfirmDialog
          title="Google account connected"
          description={`${saved.googleAccount.email} · ${saved.googleAccount.access === "read" ? "Read only" : "Read and write"}`}
          confirmLabel="Done"
          onConfirm={() => {
            onComplete?.(saved.id);
            onClose();
          }}
          onClose={onClose}
        />
      );
    return (
      <ManagedSignIn
        title={account ? `Sign in as ${account.email}` : "Choose a Google account"}
        description="Google will verify your email and ask you to approve the selected access."
        closeLabel="Close"
        pending={pending}
        error={google.error ?? list.error}
        url={google.data?.url}
        openedAt={opened}
        setOpenedAt={setOpened}
        retryDisabled={pending}
        onRetry={() => {
          if (id) request(id);
        }}
        onClose={onClose}
      />
    );
  }
  const index = steps.indexOf(step);
  const previous = steps[index - 1];
  const next = steps[index + 1];
  const visibility = shared
    ? "Each workspace member signs in separately."
    : "Only you can use this connection in this workspace.";
  const description = {
    apps: account?.email ?? visibility,
    client: "Set up your Google Cloud client.",
    review: "Review what your agents can do before signing in.",
  };
  const saveLabel = {
    apps: next === "client" ? "Continue" : "Review access",
    client: "Review access",
    review: "Sign in with Google",
  };
  const levelDescription =
    level === "read"
      ? "Agents can search and view data in the selected apps."
      : "Agents can change data in the selected apps. People stays read only.";
  const disabled =
    !services.length || invalidExpansion || (step === "review" && attached && !confirmed);
  return (
    <FormDialog
      title={title}
      size={step === "client" ? "lg" : "default"}
      description={description[step]}
      status={`Step ${index + 1} of ${steps.length}`}
      pending={pending}
      error={create.error ?? google.error}
      disabled={disabled}
      saveLabel={saveLabel[step]}
      onClose={onClose}
      onSubmit={() => {
        if (disabled) return;
        if (step === "apps" && !googleConsent.safeParse(consent).success)
          return f.setErrors({ alias: "Use a short name without control characters." });
        if (step === "client") {
          const errors = clientErrors(f.values);
          if (errors) return f.setErrors(errors);
        }
        f.setErrors({});
        if (step !== "review") {
          if (next) setStep(next);
          return;
        }
        if (id) return request(id);
        const { clientId, secret } = f.values;
        create.mutate(googleWorkspaceConnection({ tier, ...selection, clientId, secret }), {
          onSuccess: (result) => {
            setId(result.id);
            request(result.id);
          },
        });
      }}
    >
      {previous && (!id || initial) && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setConfirmed(false);
              setStep(previous);
            }}
          >
            <ArrowLeft />
            Back
          </Button>
        </div>
      )}
      {step === "apps" && (
        <>
          <FieldSet>
            <FieldLegend>Google apps</FieldLegend>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {googleWorkspaceServices.map((service) => (
                <Field key={service} orientation="horizontal">
                  <Checkbox
                    id={`${f.id}-${service}`}
                    checked={services.includes(service)}
                    disabled={!!restricted && !restricted.services.includes(service)}
                    onCheckedChange={(checked) =>
                      setServices((current) =>
                        checked === true
                          ? [...current, service]
                          : current.filter((item) => item !== service),
                      )
                    }
                  />
                  <FieldContent>
                    <FieldLabel htmlFor={`${f.id}-${service}`}>{apps[service][0]}</FieldLabel>
                  </FieldContent>
                </Field>
              ))}
            </div>
          </FieldSet>
          <SegmentedField<GoogleSelection["access"]>
            legend="Agent access"
            fit
            value={level}
            disabled={!writable || restricted?.access === "read"}
            options={[
              { value: "read", label: "Read only", icon: Eye },
              { value: "write", label: "Read and write", icon: Pencil },
            ]}
            onValueChange={setAccess}
            description={
              invalidExpansion
                ? "Keep all published apps and access levels when expanding workspace access."
                : levelDescription
            }
          />
          <TextField
            {...f.bind("alias")}
            label="Account alias (optional)"
            placeholder="Work or personal"
            maxLength={60}
          />
        </>
      )}
      {step === "client" && (
        <>
          <GoogleClientInstructions shared={shared} services={services} />
          <ManagedOAuthCallback id={`${f.id}-callback`} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField {...f.bind("clientId")} label="OAuth client ID" />
            <TextField {...f.bind("secret")} label="OAuth client secret" type="password" />
          </div>
          <p className="text-sm text-muted-foreground">
            Credentials stay on your workspace server.{" "}
            <TextLink href="https://developers.google.com/workspace/guides/configure-mcp-servers">
              Google setup guide
            </TextLink>
          </p>
        </>
      )}
      {step === "review" && (
        <>
          <GoogleAccessReview {...selection} email={account?.email} alias={consent.alias} />
          {initial && (
            <p className="text-sm text-muted-foreground">
              <TextLink href={enableUrl(services)}>Enable any new APIs</TextLink> in your Google
              Cloud project. Your current access stays in place until sign-in succeeds.
            </p>
          )}
          {shared && (!initial || expansion) && (
            <p className="text-sm">
              This sets the available access for workspace members. Each person must approve their
              own access.
            </p>
          )}
          {attached && (
            <Field orientation="horizontal">
              <Checkbox
                id={`${f.id}-confirm`}
                checked={confirmed}
                onCheckedChange={(value) => setConfirmed(value === true)}
              />
              <FieldContent>
                <FieldLabel htmlFor={`${f.id}-confirm`}>
                  Apply these permissions to all my attached agents
                </FieldLabel>
              </FieldContent>
            </Field>
          )}
        </>
      )}
    </FormDialog>
  );
}

function GoogleClientInstructions({
  shared,
  services,
}: {
  shared: boolean;
  services: GoogleWorkspaceService[];
}) {
  return (
    <div className="grid gap-2 text-sm text-muted-foreground">
      {shared ? (
        <p>
          <TextLink href={enableUrl(services)}>Enable the selected APIs</TextLink> and configure
          your{" "}
          <TextLink href="https://console.cloud.google.com/auth/overview">consent screen</TextLink>.{" "}
          <TextLink href="https://console.cloud.google.com/auth/clients/create">
            Create an OAuth client
          </TextLink>{" "}
          for your audience.
        </p>
      ) : (
        <p>
          <TextLink href="https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true">
            Set up Google Personal mode
          </TextLink>{" "}
          for one account, or use an existing client that allows this account.
        </p>
      )}
      <p>
        Choose <strong>Web application</strong>, enable{" "}
        <strong>Use this client for an AI-powered agent</strong> and add this authorized redirect
        URI.
      </p>
    </div>
  );
}

function GoogleAccessReview({
  services,
  access,
  email,
  alias,
}: GoogleSelection & { email?: string; alias: string }) {
  return (
    <>
      <div className="grid gap-1 text-sm">
        <span className="font-medium">{access === "read" ? "Read only" : "Read and write"}</span>
        <span className="wrap-anywhere text-muted-foreground">
          {email ?? "Choose your account in Google"}
          {alias && ` · Alias: ${alias}`}
        </span>
      </div>
      {access === "write" ? (
        <ul className="grid gap-3 text-sm">
          {services.map((service) => (
            <li className="flex gap-2" key={service}>
              <span className="w-20 shrink-0 font-medium">{apps[service][0]}</span>
              <span className="text-muted-foreground">{apps[service][1]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">
          Search and view data in {services.map((service) => apps[service][0]).join(", ")}.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Google shares your verified email. Only agents you attach can use this account. You can
        limit individual tools later.
      </p>
    </>
  );
}
