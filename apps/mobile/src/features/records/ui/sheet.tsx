import { permissionLevels, type PermissionLevel } from "@substrate/contracts/access/levels";

import { useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { MutationError } from "./states";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  BottomSheet,
  BottomSheetDescription,
  BottomSheetFlatList,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
  useSheetBottomInset,
} from "@/components/ui/bottom-sheet";
import { Button, ButtonFrameContext } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react-native";

/**
 * A form in a bottom sheet. It fits its fields up to 88% of the screen and rises with the keyboard.
 * While there are unsaved edits, dragging down is off and Cancel or a backdrop tap asks first.
 */
export function FormSheet({
  title,
  description,
  saveLabel = "Save",
  dirty,
  pending,
  canSave = true,
  error,
  onSave,
  onClose,
  snapPoints,
  children,
}: {
  title: string;
  description?: string;
  saveLabel?: string;
  dirty: boolean;
  pending: boolean;
  canSave?: boolean;
  error?: unknown;
  onSave: () => void;
  onClose: () => void;
  /** Fixed detents, such as `["88%"]` for a long form. By default the sheet fits the form. */
  snapPoints?: (string | number)[];
  children: ReactNode;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const [confirming, setConfirming] = useState(false);
  const close = () => {
    if (pending) return;
    if (dirty) setConfirming(true);
    else sheet.current?.close();
  };
  return (
    <BottomSheet
      ref={sheet}
      onClose={onClose}
      dismissible={!dirty && !pending}
      onDismissAttempt={close}
      snapPoints={snapPoints}
    >
      <BottomSheetHeader>
        <BottomSheetTitle>{title}</BottomSheetTitle>
        {description ? <BottomSheetDescription>{description}</BottomSheetDescription> : null}
      </BottomSheetHeader>
      <BottomSheetScrollView
        className="shrink"
        contentContainerClassName="gap-4 px-4 pb-4"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <MutationError error={error} />
        {children}
      </BottomSheetScrollView>
      <SheetFooter>
        <Button variant="outline" onPress={close} disabled={pending}>
          <Text>Cancel</Text>
        </Button>
        <Button onPress={onSave} disabled={pending || !canSave} accessibilityLabel={saveLabel}>
          <Text>{pending ? "Saving." : saveLabel}</Text>
        </Button>
      </SheetFooter>
      {confirming ? (
        <ConfirmSheet
          title="Discard changes?"
          description="Your edits haven't been saved."
          confirmLabel="Discard"
          destructive
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            sheet.current?.close();
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

/**
 * A confirmation. It stays a centered alert, as on the web (`ConfirmDialog`) and as iOS and
 * Android confirm destructive actions. Confirming a destructive action plays a haptic.
 */
export function ConfirmSheet({
  title,
  description,
  confirmLabel,
  destructive,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  error?: unknown;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {error ? (
          <AlertDialogBody>
            <MutationError error={error} />
          </AlertDialogBody>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            <Text>Cancel</Text>
          </AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            onPress={() => {
              if (destructive) haptic("destructive");
              onConfirm();
            }}
            disabled={pending}
          >
            <Text>{pending ? "Working." : confirmLabel}</Text>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export type SheetAction = {
  label: string;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
  hint?: string;
};

/** A list of actions in a bottom sheet. The sheet slides away before the chosen action runs. */
export function ActionSheet({
  title,
  actions,
  onClose,
}: {
  title: string;
  actions: SheetAction[];
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  return (
    <BottomSheet ref={sheet} onClose={onClose}>
      <BottomSheetHeader className="pb-1">
        <Text
          className="text-xs font-medium text-muted-foreground"
          role="heading"
          numberOfLines={2}
        >
          {title}
        </Text>
      </BottomSheetHeader>
      <BottomSheetScrollView
        className="shrink"
        // The sheet already keeps clear of the gesture bar; this is the menu's own end padding.
        contentContainerStyle={{ paddingBottom: 8, paddingHorizontal: 8 }}
      >
        {actions.map((action) => (
          <Button
            key={action.label}
            variant="ghost"
            pressScale={false}
            disabled={action.disabled}
            onPress={() => {
              haptic("selection");
              sheet.current?.close(action.onPress);
            }}
            className="h-auto min-h-11 flex-col items-start justify-center gap-0 px-2 py-1"
          >
            <Text className={cn("font-normal", action.destructive && "text-destructive")}>
              {action.label}
            </Text>
            {action.hint ? (
              <Text className="text-xs font-normal text-muted-foreground">{action.hint}</Text>
            ) : null}
          </Button>
        ))}
      </BottomSheetScrollView>
    </BottomSheet>
  );
}

/** Actions for one person's access: change to each other level, or remove the grant. */
export function AccessLevelSheet({
  title,
  level,
  labels,
  removeLabel,
  onChange,
  onRemove,
  onClose,
}: {
  title: string;
  level: PermissionLevel;
  labels: Record<PermissionLevel, string>;
  removeLabel: string;
  onChange: (level: PermissionLevel) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <ActionSheet
      title={title}
      onClose={onClose}
      actions={[
        ...permissionLevels
          .filter((other) => other !== level)
          .map((other) => ({
            label: `Change to ${labels[other].toLowerCase()}`,
            onPress: () => onChange(other),
          })),
        { label: removeLabel, destructive: true, onPress: onRemove },
      ]}
    />
  );
}

export type Choice<T extends string> = {
  value: T;
  label: string;
  description?: string;
  /** A leading cue, such as a task status icon. */
  icon?: ReactNode;
};

/**
 * Picks one value from a list in a bottom sheet. Long or searchable lists open at 88% so the list
 * does not resize while the person types.
 */
export function PickerSheet<T extends string>({
  title,
  choices,
  value,
  onSelect,
  onClose,
  searchable = false,
  search,
  onSearch,
  loading,
  footer,
}: {
  title: string;
  choices: Choice<T>[];
  value: T | null | undefined;
  onSelect: (value: T) => void;
  onClose: () => void;
  searchable?: boolean;
  search?: string;
  onSearch?: (value: string) => void;
  loading?: boolean;
  footer?: ReactNode;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const [localSearch, setLocalSearch] = useState("");
  const query = search ?? localSearch;
  const filtered =
    onSearch || !query
      ? choices
      : choices.filter((choice) => choice.label.toLowerCase().includes(query.toLowerCase()));
  return (
    <BottomSheet ref={sheet} onClose={onClose} snapPoints={searchable ? ["88%"] : undefined}>
      <BottomSheetHeader>
        <BottomSheetTitle>{title}</BottomSheetTitle>
      </BottomSheetHeader>
      {searchable ? (
        <View className="border-b border-border px-4 pb-2">
          <Input
            value={query}
            onChangeText={onSearch ?? setLocalSearch}
            placeholder="Search"
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={`Search ${title.toLowerCase()}`}
          />
        </View>
      ) : null}
      <BottomSheetFlatList
        className={searchable ? "flex-1" : "shrink"}
        data={filtered}
        keyExtractor={(item: Choice<T>) => item.value}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerClassName="p-2"
        ListEmptyComponent={
          <Text className="p-6 text-center text-sm text-muted-foreground">
            {loading ? "Loading." : "No matches"}
          </Text>
        }
        renderItem={({ item }: { item: Choice<T> }) => (
          <Button
            variant="ghost"
            pressScale={false}
            accessibilityLabel={item.label}
            accessibilityHint={item.description}
            accessibilityState={{ selected: item.value === value }}
            onPress={() => {
              haptic("selection");
              onSelect(item.value);
              sheet.current?.close();
            }}
            className="h-auto min-h-11 justify-start gap-1.5 px-2 py-1"
          >
            {item.icon ? <View className="w-5 items-center">{item.icon}</View> : null}
            <View className="flex-1">
              <Text className="font-normal" numberOfLines={1}>
                {item.label}
              </Text>
              {item.description ? (
                <Text className="text-xs font-normal text-muted-foreground" numberOfLines={1}>
                  {item.description}
                </Text>
              ) : null}
            </View>
            {item.value === value ? <Icon as={Check} className="text-foreground" /> : null}
          </Button>
        )}
      />
      {footer}
    </BottomSheet>
  );
}

/**
 * A sheet's actions, as the web phone dialog footer: stacked full width with the primary action on
 * top, each at least 44dp high, on the inset ground under a border.
 */
export function SheetFooter({ children }: { children: ReactNode }) {
  const inset = useSheetBottomInset();
  return (
    <ButtonFrameContext.Provider value="h-auto min-h-11">
      <View
        className="flex-col-reverse gap-2 border-t border-border bg-inset px-4 pt-3"
        style={{ marginBottom: -inset, paddingBottom: inset + 12 }}
      >
        {children}
      </View>
    </ButtonFrameContext.Provider>
  );
}
