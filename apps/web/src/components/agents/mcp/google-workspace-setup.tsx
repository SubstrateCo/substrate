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

import { useFormFields } from "./connection-labels";
import { ManagedOAuthCallback, SegmentedField, TextField } from "./form-fields";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogBody,
} from "@/components/ui/dialog";
import { Field, FieldContent, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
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
  const { create, google } = useManagedMcpMutations(userId, organizationId);
  const [initial] = useState(connection);
  const account = initial?.googleAccount;
  const limit = initial?.googleLimit;
  const [services, setServices] = useState<GoogleWorkspaceService[]>(
    account?.services ?? limit?.services ?? ["drive"],
  );
  const [access, setAccess] = useState<GoogleSelection["access"]>(account?.access ?? "read");
  const [step, setStep] = useState<"apps" | "client" | "review" | "browser">("apps");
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
      return opened &&
        Date.now() - opened < 600000 &&
        (current?.googleAccount?.revision ?? 0) < revision
        ? 2000
        : false;
    },
  });
  const saved = list.data?.connections.find((item) => item.id === id);
  const shared = tier === "workspace";
  const manager = shared && initial?.canManage;
  const writable = services.some((service) => googleWorkspaceProducts[service].writes.length);
  const level = writable ? access : "read";
  const selected = googleWorkspaceServices.filter((service) => services.includes(service));
  const policy = selected.length
    ? googleWorkspacePolicy({ services: selected, access: level })
    : undefined;
  const ceiling = limit && googleWorkspacePolicy(limit);
  const expands = ceiling && policy?.tools.some((tool) => !ceiling.tools.includes(tool));
  const invalidExpansion =
    manager && expands && ceiling.tools.some((tool) => !policy?.tools.includes(tool));
  const attached = !!initial?.agentIds.length;
  const pending = create.isPending || google.isPending;
  const title = account ? "Manage Google access" : "Add Google account";
  const steps = initial ? ["apps", "review"] : ["apps", "client", "review"];
  const consent = {
    services: selected,
    access: level,
    alias: f.values.alias.trim(),
    revision,
    confirmExpansion: confirmed,
  };
  const request = (connectionId: string) => {
    setOpened(undefined);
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
    const modal = modalDialogProps({ pending, onClose });
    return (
      <Dialog {...modal.root}>
        <DialogContent {...modal.content}>
          <DialogHeader>
            <DialogTitle>
              {account ? `Sign in as ${account.email}` : "Choose a Google account"}
            </DialogTitle>
            <DialogDescription>
              {opened
                ? "Finish signing in through your browser. If you canceled or the link expired, get a new link."
                : "Google will verify your email and ask you to approve the selected access."}
            </DialogDescription>
          </DialogHeader>
          {(google.error || list.error) && (
            <DialogBody>
              <FormMessage error={google.error ?? list.error} />
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            {!opened && google.data ? (
              <Button externalHref={google.data.url} onClick={() => setOpened(Date.now())}>
                Continue in your browser
              </Button>
            ) : (
              <Button
                disabled={pending}
                onClick={() => {
                  if (id) request(id);
                }}
              >
                Get a new link
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  const visibility = shared
    ? "Each workspace member signs in separately."
    : "Only you can use this connection in this workspace.";
  const description = {
    apps: account?.email ?? visibility,
    client: "Set up your Google Cloud client.",
    review: "Review what your agents can do before signing in.",
  };
  const saveLabel = {
    apps: initial ? "Review access" : "Continue",
    client: "Review access",
    review: "Sign in with Google",
  };
  const levelDescription =
    level === "read"
      ? "Agents can search and view data in the selected apps."
      : "Agents can change data in the selected apps. People stays read only.";
  return (
    <FormDialog
      title={title}
      size={step === "client" ? "lg" : "default"}
      description={description[step]}
      status={`Step ${steps.indexOf(step) + 1} of ${steps.length}`}
      pending={pending}
      error={create.error ?? google.error}
      disabled={
        !services.length || invalidExpansion || (step === "review" && attached && !confirmed)
      }
      saveLabel={saveLabel[step]}
      onClose={onClose}
      onSubmit={() => {
        if (step === "apps") {
          if (!googleConsent.safeParse(consent).success)
            return f.setErrors({ alias: "Use a short name without control characters." });
          setStep(initial ? "review" : "client");
        } else if (step === "client") {
          if (!f.values.clientId.trim() || f.values.clientId.trim().length > 500)
            return f.setErrors({ clientId: "Enter your Google OAuth client ID." });
          if (
            !f.values.secret.trim() ||
            f.values.secret.length > 16384 ||
            /[\r\n]/.test(f.values.secret)
          )
            return f.setErrors({ secret: "Enter your Google OAuth client secret." });
          setStep("review");
        } else if (id) request(id);
        else
          create.mutate(
            googleWorkspaceConnection({
              tier,
              services: selected,
              access: level,
              clientId: f.values.clientId,
              secret: f.values.secret,
            }),
            {
              onSuccess: (result) => {
                setId(result.id);
                request(result.id);
              },
            },
          );
        f.setErrors({});
      }}
    >
      {step !== "apps" && (!id || initial) && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setConfirmed(false);
              setStep(step === "review" && !initial ? "client" : "apps");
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
                    disabled={!!initial && !initial.canManage && !limit?.services.includes(service)}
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
            disabled={!writable || (!!initial && !initial.canManage && limit?.access === "read")}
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
          <div className="grid gap-2 text-sm text-muted-foreground">
            {shared ? (
              <p>
                <TextLink href={enableUrl(services)}>Enable the selected APIs</TextLink> and
                configure your{" "}
                <TextLink href="https://console.cloud.google.com/auth/overview">
                  consent screen
                </TextLink>
                .{" "}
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
              <strong>Use this client for an AI-powered agent</strong> and add this authorized
              redirect URI.
            </p>
          </div>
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
          <div className="grid gap-1 text-sm">
            <span className="font-medium">{level === "read" ? "Read only" : "Read and write"}</span>
            <span className="wrap-anywhere text-muted-foreground">
              {account?.email ?? "Choose your account in Google"}
              {consent.alias && ` · Alias: ${consent.alias}`}
            </span>
          </div>
          {level === "write" ? (
            <ul className="grid gap-3 text-sm">
              {selected.map((service) => (
                <li className="flex gap-2" key={service}>
                  <span className="w-20 shrink-0 font-medium">{apps[service][0]}</span>
                  <span className="text-muted-foreground">{apps[service][1]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">
              Search and view data in {selected.map((service) => apps[service][0]).join(", ")}.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Google shares your verified email. Only agents you attach can use this account. You can
            limit individual tools later.
          </p>
          {initial && (
            <p className="text-sm text-muted-foreground">
              <TextLink href={enableUrl(services)}>Enable any new APIs</TextLink> in your Google
              Cloud project. Your current access stays in place until sign-in succeeds.
            </p>
          )}
          {shared && (!initial || (manager && expands)) && (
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
