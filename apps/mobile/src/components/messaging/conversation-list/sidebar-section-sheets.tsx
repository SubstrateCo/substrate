import {
  createSidebarSectionInput,
  sidebarSectionLimits,
  type SidebarSection,
} from "@substrate/contracts/messaging/sidebar";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { ActionSheet, ConfirmSheet, FormSheet } from "@/features/records/ui/sheet";

export function SectionNameSheet({
  name,
  conversationName,
  pending,
  error,
  onSave,
  onClose,
}: {
  /** The current name of a section being renamed. */
  name?: string;
  /** The conversation that moves into the new section. */
  conversationName?: string;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const renaming = name !== undefined;
  const [value, setValue] = useState(name ?? "");
  const parsed = createSidebarSectionInput.shape.name.safeParse(value);
  let description = "Only you see your sections.";
  if (!renaming && conversationName)
    description = `${conversationName} moves into the new section. Only you see your sections.`;
  return (
    <FormSheet
      title={renaming ? "Rename section" : "Create a section"}
      description={description}
      saveLabel={renaming ? "Save" : "Create"}
      dirty={value !== (name ?? "")}
      pending={pending}
      canSave={parsed.success}
      error={error}
      onClose={onClose}
      onSave={() => parsed.success && onSave(parsed.data)}
    >
      <Text className="text-sm font-medium">Name</Text>
      <Input
        accessibilityLabel="Name"
        placeholder="e.g. Clients, Launch, Leadership"
        value={value}
        onChangeText={setValue}
        maxLength={sidebarSectionLimits.name}
        autoFocus
        autoComplete="off"
        returnKeyType="done"
        onSubmitEditing={() => parsed.success && onSave(parsed.data)}
      />
    </FormSheet>
  );
}

export function DeleteSectionSheet({
  name,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  name: string;
  pending: boolean;
  error: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmSheet
      title={`Delete "${name}"?`}
      description="Its conversations move back to Channels, Partner channels and Direct messages. You stay in every conversation."
      confirmLabel="Delete section"
      destructive
      pending={pending}
      error={error}
      onCancel={onClose}
      onConfirm={onConfirm}
    />
  );
}

/** A section header's menu: rename, move up or down, delete. */
export function SectionMenuSheet({
  section,
  first,
  last,
  onRename,
  onMoveUp,
  onMoveDown,
  onDelete,
  onClose,
}: {
  section: SidebarSection;
  first: boolean;
  last: boolean;
  onRename: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <ActionSheet
      title={section.name}
      onClose={onClose}
      actions={[
        { label: "Rename section…", onPress: onRename },
        { label: "Move section up", onPress: onMoveUp, disabled: first },
        { label: "Move section down", onPress: onMoveDown, disabled: last },
        { label: "Delete section…", onPress: onDelete, destructive: true },
      ]}
    />
  );
}
