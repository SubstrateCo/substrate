import type { McpCatalogEntry } from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId, useState } from "react";

import { CatalogBrowser, type CatalogCategory } from "./catalog-browser";
import { CatalogSetup } from "./catalog-setup";
import { mcpErrorMessage } from "../connection-labels";
import { SignInBody, SignInFooter, type SignInState } from "../sign-in-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldSet } from "@/components/ui/field";
import { catalogSetup, emptyCatalogSetup } from "@/lib/agents/mcp/catalog-setup";
import type { McpConnectionSave } from "@/lib/desktop/agents/mcp-connections";
import { ArrowLeft } from "lucide-react";

type Step =
  | { kind: "browse" }
  | { kind: "setup"; entry: McpCatalogEntry }
  | { kind: "signIn"; entry: McpCatalogEntry };

function stepCopy(step: Step) {
  switch (step.kind) {
    case "browse":
      return {
        title: "Add a connection",
        description:
          "Give this agent tools from a service you use. The connection stays on this desktop, and other agents here can use it too.",
      };
    case "setup":
      return {
        title: `Add ${step.entry.name}`,
        description: "Choose how to connect. Keys and sign-ins stay on this desktop.",
      };
    case "signIn":
      return {
        title: `Sign in to ${step.entry.name}`,
        description: `${step.entry.name} is added. Sign in so the agent can use it.`,
      };
  }
}

/** Pick a catalog entry, set it up and sign in, all in one dialog. */
export function AddConnectionDialog({
  addedCatalogIds,
  logos,
  saving,
  saveError,
  signIn,
  onSave,
  onResetSave,
  onSignIn,
  onAdded,
  onCustom,
  onClose,
  onRestoreFocus,
}: {
  addedCatalogIds: ReadonlySet<string>;
  /** Catalog logos as data URIs, by catalog ID. */
  logos?: Readonly<Record<string, string>>;
  saving: boolean;
  saveError: Error | null;
  signIn: SignInState;
  /** Saves the connection for this agent and calls back with its ID. */
  onSave: (input: Omit<McpConnectionSave, "agentId">, onSaved: (id: string) => void) => void;
  /** Clears the last save error. */
  onResetSave: () => void;
  onSignIn: (id: string, name: string) => void;
  /** A connection that needs no sign-in was added. */
  onAdded: (name: string) => void;
  onCustom: () => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const id = useId();
  const [step, setStep] = useState<Step>({ kind: "browse" });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CatalogCategory>("all");
  const entry = step.kind === "browse" ? undefined : step.entry;
  const form = useForm({
    // The setup is one value: CatalogSetup sends partial changes across its fields.
    defaultValues: { setup: emptyCatalogSetup() },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => entry && catalogSetup(entry, value.setup).errors,
    },
    onSubmit: ({ value }) => {
      const setup = entry && catalogSetup(entry, value.setup);
      if (!entry || !setup?.connection) return;
      const { signIn: needsSignIn, ...input } = setup;
      onSave(input, (connectionId) => {
        if (!needsSignIn) return onAdded(entry.name);
        setStep({ kind: "signIn", entry });
        onSignIn(connectionId, entry.name);
      });
    },
  });
  const values = useSelector(form.store, (state) => state.values.setup);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic);
  const copy = stepCopy(step);
  const close = () => (step.kind === "signIn" && signIn.pending ? signIn.onCancel() : onClose());
  const modal = modalDialogProps({ pending: saving, onClose: close, onRestoreFocus });
  const signsIn = entry && (entry.auth[values.method] ?? entry.auth[0]).type !== "token";
  return (
    <Dialog {...modal.root}>
      <DialogContent size="lg" {...modal.content}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {step.kind === "browse" && (
          <DialogBody>
            <CatalogBrowser
              query={query}
              onQuery={setQuery}
              category={category}
              onCategory={setCategory}
              addedIds={addedCatalogIds}
              logos={logos}
              onCustom={onCustom}
              onSelect={(next) => {
                form.reset({ setup: emptyCatalogSetup() });
                onResetSave();
                setStep({ kind: "setup", entry: next });
              }}
            />
          </DialogBody>
        )}
        {step.kind === "setup" && (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!saving) void form.handleSubmit();
            }}
          >
            <DialogBody>
              <FieldSet disabled={saving} className="min-w-0">
                <CatalogSetup
                  id={id}
                  entry={step.entry}
                  logo={logos?.[step.entry.id]}
                  values={values}
                  errors={errors}
                  onChange={(change) =>
                    form.setFieldValue("setup", (current) => ({ ...current, ...change }))
                  }
                />
              </FieldSet>
              {saveError && (
                <FormMessage
                  error={mcpErrorMessage(
                    saveError,
                    `We couldn't add ${step.entry.name}. Try again.`,
                  )}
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
                  setStep({ kind: "browse" });
                }}
              >
                <ArrowLeft />
                Back
              </Button>
              <PendingButton type="submit" pending={saving}>
                {signsIn ? "Add and sign in" : "Add"}
              </PendingButton>
            </DialogFooter>
          </form>
        )}
        {step.kind === "signIn" && (
          <>
            <DialogBody>
              <SignInBody name={step.entry.name} {...signIn} />
            </DialogBody>
            <SignInFooter {...signIn} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
