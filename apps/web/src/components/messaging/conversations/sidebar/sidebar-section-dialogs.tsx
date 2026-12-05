import {
  createSidebarSectionInput,
  sidebarSectionLimits,
} from "@substrate/contracts/messaging/sidebar";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";

type DialogState = {
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onRestoreFocus: () => void;
};

export function SidebarSectionNameDialog({
  name,
  conversationName,
  onSave,
  ...state
}: DialogState & {
  /** The current name of a section being renamed. */
  name?: string;
  /** The conversation that moves into the new section. */
  conversationName?: string;
  onSave: (name: string) => void;
}) {
  const renaming = name !== undefined;
  let description =
    "Group channels and direct messages in your sidebar. Only you see your sections.";
  if (renaming) description = "Only you see your sections.";
  else if (conversationName)
    description = `${conversationName} moves into the new section. Only you see your sections.`;
  return (
    <FormDialog
      title={renaming ? "Rename section" : "Create a section"}
      description={description}
      saveLabel={renaming ? "Save" : "Create"}
      nativeValidation
      {...state}
      onSubmit={(form) => {
        // A blank name reaches the server, which explains what to enter.
        const parsed = createSidebarSectionInput.shape.name.safeParse(form.get("name"));
        onSave(parsed.success ? parsed.data : "");
      }}
    >
      <NativeField
        id="sidebar-section-name"
        name="name"
        label="Name"
        placeholder="e.g. Clients, Launch, Leadership"
        defaultValue={name}
        maxLength={sidebarSectionLimits.name}
        required
        missingMessage="Enter a name for the section."
        autoComplete="off"
        autoFocus
      />
    </FormDialog>
  );
}

export function DeleteSidebarSectionDialog({
  name,
  onConfirm,
  ...state
}: DialogState & { name: string; onConfirm: () => void }) {
  return (
    <ConfirmDialog
      title={`Delete “${name}”?`}
      description="Its conversations move back to Channels, Partner channels and Direct messages. You stay in every conversation."
      confirmLabel="Delete section"
      destructive
      {...state}
      onConfirm={onConfirm}
    />
  );
}
