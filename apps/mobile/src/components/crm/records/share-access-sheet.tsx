import { permissionLevels, type PermissionLevel } from "@substrate/contracts/access/levels";

import { useMutation } from "@tanstack/react-query";

import { useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import {
  BottomSheet,
  BottomSheetDescription,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { errorText } from "@/features/records/format";
import { Chip, ListButton } from "@/features/records/ui/rows";
import { AccessLevelSheet, ConfirmSheet, PickerSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Check, UserPlus } from "lucide-react-native";

export type SharePerson = { entityId: string; name: string; email: string };
export type ShareMember = {
  actorEntityId: string;
  level: PermissionLevel;
  name?: string;
  type?: "human" | "agent";
};
type Change = { people: SharePerson[]; level: PermissionLevel | null };

/** More access sections, such as a project's agents, shown in their own tab. */
export type ShareAccessTab = { value: string; label: string; count?: number; content: ReactNode };

const addPeopleTitle = "Add people";

/**
 * Who can open a resource, as the web "Share" / "View access" sheet: add several people at once
 * with one level, change or remove one person, each after a confirmation, and Undo a level change.
 */
export function ShareAccessSheet({
  name,
  description,
  accessNote = "Direct access · These people's agents use the same access.",
  people,
  members,
  labels,
  ownerNoun = "owner",
  canManage = true,
  defaultLevel = "edit",
  effect,
  outcome,
  loading = false,
  loadError,
  onRetry,
  renderAvatar,
  tabs = [],
  onSave,
  onSettled,
  onClose,
}: {
  name: string;
  description: string;
  accessNote?: string;
  people: readonly SharePerson[];
  members: readonly ShareMember[];
  labels: Record<PermissionLevel, string>;
  ownerNoun?: string;
  canManage?: boolean;
  defaultLevel?: PermissionLevel;
  effect: (person: string, level: PermissionLevel | null) => string;
  /** The toast after one person's level changes, such as "can now edit this project". */
  outcome: (level: PermissionLevel) => string;
  loading?: boolean;
  loadError?: Error | null;
  onRetry?: () => void;
  renderAvatar?: (member: ShareMember) => ReactNode;
  tabs?: ShareAccessTab[];
  onSave: (actorEntityId: string, level: PermissionLevel | null) => Promise<void>;
  /** Refreshes the resource once a batch ends, including after a partial failure. */
  onSettled: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const [tab, setTab] = useState("people");
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<SharePerson | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const nameOf = (member: ShareMember) =>
    member.name ??
    people.find((person) => person.entityId === member.actorEntityId)?.name ??
    "Former member";
  const available = people.filter(
    (person) => !members.some((member) => member.actorEntityId === person.entityId),
  );
  const owners = members.filter((member) => member.level === "owner").length;
  const apply = useMutation({
    mutationFn: async (next: Change) => {
      for (const person of next.people) await onSave(person.entityId, next.level);
    },
    onSettled,
  });
  const undoLevel = (actorEntityId: string, level: PermissionLevel, person: string) => {
    const feedback = captureToast();
    onSave(actorEntityId, level)
      .then(() => feedback.success(`${person} ${outcome(level)}.`))
      .catch((error: Error) =>
        feedback.error(errorText(error, "Couldn't change access. Try again.")),
      )
      .finally(onSettled);
  };
  const confirm = (next: Change) => {
    const feedback = captureToast();
    const member =
      next.people.length === 1
        ? members.find((item) => item.actorEntityId === next.people[0]!.entityId)
        : undefined;
    apply.mutate(next, {
      onSuccess: () => {
        setChange(null);
        // A changed level of one existing member can go back with Undo.
        const undo =
          member && next.level && member.level !== next.level
            ? { member, previous: member.level, level: next.level, person: nameOf(member) }
            : null;
        if (undo)
          feedback.success(`${undo.person} ${outcome(undo.level)}.`, {
            action: {
              label: "Undo",
              onClick: () => undoLevel(undo.member.actorEntityId, undo.previous, undo.person),
            },
          });
        else feedback.success(next.level === null ? "Direct access removed." : "Access updated.");
      },
    });
  };
  let peoplePanel: ReactNode;
  if (loading) peoplePanel = <LoadingRows rows={2} label="Loading access" />;
  else if (loadError)
    peoplePanel = <ErrorState compact error={loadError} noun="access" onRetry={onRetry} />;
  else
    peoplePanel = (
      <>
        {canManage ? (
          <Button
            variant="outline"
            className="self-start"
            disabled={!available.length || apply.isPending}
            onPress={() => setPicking(true)}
          >
            <Icon as={UserPlus} className="size-4 text-foreground" />
            <Text>{addPeopleTitle}</Text>
          </Button>
        ) : null}
        <View className="gap-1">
          <Text className="text-xs font-medium text-muted-foreground">
            People with access{members.length ? ` · ${members.length}` : ""}
          </Text>
          <Text className="text-xs text-muted-foreground">{accessNote}</Text>
        </View>
        <View>
          {members.map((member) => {
            const person = people.find((item) => item.entityId === member.actorEntityId);
            const lastOwner = member.level === "owner" && owners === 1;
            const label = nameOf(member);
            return (
              <ListButton
                key={member.actorEntityId}
                disabled={!canManage || lastOwner || member.type === "agent"}
                accessibilityLabel={`${label}, ${labels[member.level]}`}
                onPress={() =>
                  setSelected(person ?? { entityId: member.actorEntityId, name: label, email: "" })
                }
                className="min-h-12 gap-3 px-0 py-2 disabled:opacity-100"
              >
                {renderAvatar?.(member) ?? <PersonAvatar name={label} size="sm" />}
                <View className="min-w-0 flex-1">
                  <Text numberOfLines={1} className="text-sm font-medium">
                    {label}
                  </Text>
                  <Text numberOfLines={1} className="text-xs text-muted-foreground">
                    {member.type === "agent"
                      ? "Agent"
                      : person?.email || "Outside this organization"}
                  </Text>
                </View>
                <Chip label={labels[member.level]} tone="outline" />
              </ListButton>
            );
          })}
        </View>
        {canManage && owners === 1 ? (
          <Text className="text-xs text-muted-foreground">
            Add another {ownerNoun} before changing or removing the only {ownerNoun}.
          </Text>
        ) : null}
      </>
    );
  return (
    <BottomSheet ref={sheet} onClose={onClose} snapPoints={["88%"]}>
      <BottomSheetHeader className="gap-1">
        <BottomSheetTitle>{canManage ? `Share ${name}` : `${name} access`}</BottomSheetTitle>
        <BottomSheetDescription>{description}</BottomSheetDescription>
      </BottomSheetHeader>
      {tabs.length ? (
        <SegmentedControl
          variant="line"
          accessibilityLabel="Access sections"
          value={tab}
          onValueChange={setTab}
          options={[
            { value: "people", label: "People", count: members.length },
            ...tabs.map(({ value, label, count }) => ({ value, label, count })),
          ]}
        />
      ) : null}
      <BottomSheetScrollView contentContainerClassName="gap-4 px-4 pb-8 pt-4">
        {tab === "people" ? peoplePanel : tabs.find((item) => item.value === tab)?.content}
      </BottomSheetScrollView>
      {picking ? (
        <SharePeoplePicker
          people={available}
          labels={labels}
          defaultLevel={defaultLevel}
          onClose={() => setPicking(false)}
          onReview={(picked, level) => setChange({ people: picked, level })}
        />
      ) : null}
      {selected ? (
        <AccessLevelSheet
          title={selected.name}
          level={
            members.find((member) => member.actorEntityId === selected.entityId)?.level ?? "view"
          }
          labels={labels}
          removeLabel="Remove direct access"
          onChange={(level) => setChange({ people: [selected], level })}
          onRemove={() => setChange({ people: [selected], level: null })}
          onClose={() => setSelected(null)}
        />
      ) : null}
      {change ? (
        <ConfirmSheet
          title={change.level === null ? "Remove direct access?" : "Change access?"}
          description={
            change.people.length === 1
              ? effect(change.people[0]!.name, change.level)
              : `Share ${name} with ${change.people.length} people? ${change.people.map((person) => effect(person.name, change.level)).join(" ")}`
          }
          confirmLabel={change.level === null ? "Remove access" : "Share"}
          destructive={change.level === null}
          pending={apply.isPending}
          error={apply.error}
          onCancel={() => {
            setChange(null);
            apply.reset();
          }}
          onConfirm={() => confirm(change)}
        />
      ) : null}
    </BottomSheet>
  );
}

/** Picks several people and one access level, as the web share form. */
function SharePeoplePicker({
  people,
  labels,
  defaultLevel,
  onReview,
  onClose,
}: {
  people: SharePerson[];
  labels: Record<PermissionLevel, string>;
  defaultLevel: PermissionLevel;
  onReview: (people: SharePerson[], level: PermissionLevel) => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [level, setLevel] = useState<PermissionLevel>(defaultLevel);
  const [choosingLevel, setChoosingLevel] = useState(false);
  const chosen = people.filter((person) => picked.includes(person.entityId));
  return (
    <BottomSheet ref={sheet} onClose={onClose} snapPoints={["88%"]}>
      <BottomSheetHeader className="border-b border-border">
        <BottomSheetTitle>{addPeopleTitle}</BottomSheetTitle>
      </BottomSheetHeader>
      <BottomSheetScrollView contentContainerClassName="pb-4">
        {people.map((person) => {
          const on = picked.includes(person.entityId);
          return (
            <ListButton
              key={person.entityId}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={person.name}
              onPress={() => {
                haptic("selection");
                setPicked((current) =>
                  on
                    ? current.filter((id) => id !== person.entityId)
                    : [...current, person.entityId],
                );
              }}
              className="min-h-12 gap-3 border-b border-border px-5 py-2"
            >
              <PersonAvatar name={person.name} size="sm" />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-[15px]">
                  {person.name}
                </Text>
                {person.email ? (
                  <Text numberOfLines={1} className="text-xs text-muted-foreground">
                    {person.email}
                  </Text>
                ) : null}
              </View>
              <View
                className={cn(
                  "size-5 items-center justify-center rounded border",
                  on ? "border-primary bg-primary" : "border-border",
                )}
              >
                {on ? <Icon as={Check} className="size-3.5 text-primary-foreground" /> : null}
              </View>
            </ListButton>
          );
        })}
      </BottomSheetScrollView>
      <View className="flex-row items-center gap-2 border-t border-border px-4 py-3">
        <Button variant="outline" onPress={() => setChoosingLevel(true)}>
          <Text>{labels[level]}</Text>
        </Button>
        <View className="flex-1" />
        <Button
          disabled={!chosen.length}
          onPress={() => sheet.current?.close(() => onReview(chosen, level))}
        >
          <Text>{chosen.length > 1 ? `Share with ${chosen.length}` : "Share"}</Text>
        </Button>
      </View>
      {choosingLevel ? (
        <PickerSheet
          title="Access level"
          value={level}
          choices={permissionLevels.map((value) => ({ value, label: labels[value] }))}
          onSelect={setLevel}
          onClose={() => setChoosingLevel(false)}
        />
      ) : null}
    </BottomSheet>
  );
}
