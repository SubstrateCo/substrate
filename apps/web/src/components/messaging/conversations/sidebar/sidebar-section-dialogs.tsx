import {
  createSidebarSectionInput,
  sidebarSectionLimits,
} from "@substrate/contracts/messaging/sidebar";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";

export function SidebarSectionNameDialog({
  name,
  conversationName,
  onSave,
  ...state
}: {
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onRestoreFocus: () => void;
  /** The current name of a section being renamed. */
  name?: string;
  /** The conversation that moves into the new section. */
  conversationName?: string;
  onSave: (name: string) => void;
}) {
  const renaming = name !== undefined;
  const description =
    !renaming && conversationName
      ? `${conversationName} moves into the new section. Only you see your sections.`
      : "Only you see your sections.";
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
