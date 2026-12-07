import {
  permissionLabels,
  permissionLevels,
  permissionVerbs,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";
import { View } from "react-native";

import {
  BottomSheet,
  BottomSheetDescription,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { FileAccess } from "@/features/files/api";
import { filesQueries, useFilesWrite } from "@/features/files/queries";
import { Chip, Row, SectionHeader } from "@/features/records/ui/rows";
import { AccessLevelSheet, ConfirmSheet, PickerSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { UserPlus, UserRound } from "lucide-react-native";

type Person = Pick<FileAccess["people"][number], "entityId" | "name">;

const description =
  "Choose who can open this item. Folder access also applies to all its contents.";
type Change = { person: Person; level: PermissionLevel | null };

/**
 * Who can open a file or folder, as the web's access sheet shows it: add people at the top, then
 * everyone with direct access. Folder access also applies to its contents. Only an owner of the
 * item that holds its access can change it.
 */
export function FileAccessSheet({
  scope,
  record,
  onOpenFolder,
  onClose,
}: {
  scope: QueryScope;
  record: LibraryRecord;
  onOpenFolder: (folderId: string) => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const access = useQuery(filesQueries.access(scope, record.entityId));
  const write = useFilesWrite(scope);
  const direct = record.accessEntityId === record.entityId;
  const canManage = record.level === "owner" && direct;
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  const [selected, setSelected] = useState<(Person & { level: PermissionLevel }) | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [status, setStatus] = useState("");
  const people = access.data?.people ?? [];
  const members = (access.data?.members ?? []).map((member) => ({
    ...member,
    name: people.find((item) => item.entityId === member.actorEntityId)?.name ?? "Workspace member",
  }));
  const available = people.filter(
    (item) => !members.some((member) => member.actorEntityId === item.entityId),
  );
  const owners = members.filter((member) => member.level === "owner").length;
  const scopeName = record.entityType === "file" ? record.name : `${record.name} and its contents`;
  const effect = (name: string, level: PermissionLevel | null) =>
    level
      ? `${name} will be able to ${permissionVerbs[level]} ${scopeName}.`
      : `${name} will lose direct access to ${scopeName}.`;
  const review = (next: Change) => {
    write.share.reset();
    setStatus("");
    setChange(next);
  };
  let body = (
    <>
      {canManage ? (
        <View className="gap-2 px-5 pb-2 pt-4">
          <Text className="text-sm font-medium">Add people</Text>
          <Button
            variant="outline"
            className="justify-start"
            disabled={!available.length || write.share.isPending}
            onPress={() => setAdding(true)}
            accessibilityLabel="Add people"
          >
            <Icon as={UserPlus} className="size-4 text-muted-foreground" />
            <Text className="flex-1 text-base font-normal text-muted-foreground">
              {available.length ? "Search people" : "Everyone already has access"}
            </Text>
          </Button>
          {status ? (
            <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
              {status}
            </Text>
          ) : null}
        </View>
      ) : null}
      <SectionHeader title="People with access" count={members.length || undefined} />
      <Text className="px-4 pb-2 text-xs text-muted-foreground">
        {direct
          ? "Direct access · These people’s agents use the same access."
          : "Inherited from top-level folder · Open folder to manage access"}
      </Text>
      {!direct ? (
        <View className="px-4 pb-2">
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onPress={() => sheet.current?.close(() => onOpenFolder(record.accessEntityId))}
          >
            <Text>Open folder</Text>
          </Button>
        </View>
      ) : null}
      <View className="border-t border-border">
        {members.map((member) => {
          const onlyOwner = member.level === "owner" && owners === 1;
          return (
            <Row
              key={member.actorEntityId}
              title={member.name}
              leading={<Icon as={UserRound} className="size-4 text-muted-foreground" />}
              trailing={<Chip label={permissionLabels[member.level]} tone="outline" />}
              accessibilityLabel={`${member.name}, ${permissionLabels[member.level]}`}
              onPress={
                canManage && !onlyOwner
                  ? () =>
                      setSelected({
                        entityId: member.actorEntityId,
                        name: member.name,
                        level: member.level,
                      })
                  : undefined
              }
            />
          );
        })}
        {!members.length ? (
          <Text className="px-4 py-3 text-sm text-muted-foreground">No one has direct access.</Text>
        ) : null}
      </View>
      {canManage && owners === 1 ? (
        <Text className="px-4 py-2 text-xs text-muted-foreground">
          Add another owner before changing or removing the only owner.
        </Text>
      ) : null}
    </>
  );
  if (access.isPending) body = <LoadingRows rows={2} label="Loading access" />;
  else if (access.error)
    body = (
      <ErrorState
        compact
        error={access.error}
        noun="access"
        onRetry={() => void access.refetch()}
      />
    );
  return (
    <BottomSheet ref={sheet} onClose={onClose} snapPoints={["88%"]}>
      <BottomSheetHeader className="border-b border-border">
        <BottomSheetTitle numberOfLines={2}>
          {canManage ? `Share ${record.name}` : `${record.name} access`}
        </BottomSheetTitle>
        <BottomSheetDescription>{description}</BottomSheetDescription>
      </BottomSheetHeader>
      <BottomSheetScrollView className="flex-1" contentContainerClassName="pb-8">
        {body}
      </BottomSheetScrollView>
      {adding ? (
        <PickerSheet
          title="Add people"
          searchable
          choices={available.map((item) => ({
            value: item.entityId,
            label: item.name,
            description: item.email,
          }))}
          value={null}
          onSelect={(id) => {
            const chosen = available.find((item) => item.entityId === id);
            if (chosen) setPerson({ entityId: chosen.entityId, name: chosen.name });
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {person ? (
        <PickerSheet
          title={`Access for ${person.name}`}
          choices={permissionLevels.map((level) => ({
            value: level,
            label: permissionLabels[level],
            description: effect(person.name, level),
          }))}
          value={null}
          onSelect={(level) => review({ person, level })}
          onClose={() => setPerson(null)}
        />
      ) : null}
      {selected ? (
        <AccessLevelSheet
          title={selected.name}
          level={selected.level}
          labels={permissionLabels}
          removeLabel="Remove direct access"
          onChange={(level) => review({ person: selected, level })}
          onRemove={() => review({ person: selected, level: null })}
          onClose={() => setSelected(null)}
        />
      ) : null}
      {change ? (
        <ConfirmSheet
          title={change.level === null ? "Remove direct access?" : "Change access?"}
          description={effect(change.person.name, change.level)}
          destructive={change.level === null}
          confirmLabel={change.level === null ? "Remove access" : "Share"}
          pending={write.share.isPending}
          error={write.share.error}
          onCancel={() => {
            setChange(null);
            write.share.reset();
          }}
          onConfirm={() =>
            write.share.mutate(
              {
                recordId: record.entityId,
                actorEntityId: change.person.entityId,
                level: change.level,
              },
              {
                onSuccess: () => {
                  setStatus(change.level === null ? "Direct access removed." : "Access updated.");
                  setChange(null);
                },
              },
            )
          }
        />
      ) : null}
    </BottomSheet>
  );
}
