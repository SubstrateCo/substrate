import { atLeast } from "@substrate/contracts/access/levels";
import type { LibraryRecord } from "@substrate/contracts/files/library";
import { libraryOrder } from "@substrate/contracts/files/presentation";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { ScrollView, View } from "react-native";

import { fileCapabilities, FileActionSheets, useFileActions } from "./file-actions";
import { FileNameSheet } from "./file-forms";
import { FileRow, FileTile, type FileItemHandlers } from "./file-items";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { ScreenHeader } from "@/components/workspace/screen";
import { filesLayout } from "@/features/files/preferences";
import {
  filesQueries,
  useFilesWrite,
  type FilesKind,
  type FilesView,
} from "@/features/files/queries";
import { openFile, openFolder } from "@/features/files/routes";
import { useFileUploads } from "@/features/files/use-file-uploads";
import { pickDocuments, pickPhotos } from "@/features/messaging/composer/pick-files";
import { useDevicePreference } from "@/features/preferences/device-preference";
import { errorText, newRequestId } from "@/features/records/format";
import { useDebounced } from "@/features/records/ui/layout";
import { PagedList } from "@/features/records/ui/record-list";
import { ActionSheet, PickerSheet } from "@/features/records/ui/sheet";
import { MutationError } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import {
  ChevronDown,
  Files,
  Folder,
  Info,
  LayoutGrid,
  List,
  Plus,
  Trash2,
  Upload,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react-native";

const views: { key: FilesView; label: string; icon: LucideIcon }[] = [
  { key: "all", label: "All files", icon: Files },
  { key: "mine", label: "My files", icon: UserRound },
  { key: "shared", label: "Shared with me", icon: Users },
];
const layouts = [
  { value: "list", label: "List", icon: List },
  { value: "grid", label: "Thumbnails", icon: LayoutGrid },
] as const;
const kinds = [
  { value: "all", label: "All types" },
  { value: "folder", label: "Folders" },
  { value: "file", label: "Files" },
] as const;

/** The views of the web's Files sidebar, as its phone layout shows them above the page. */
function ViewStrip({ view, onChange }: { view: FilesView; onChange: (view: FilesView) => void }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel="File views"
      className="flex-none border-b border-border"
      contentContainerClassName="gap-1 px-2 py-1.5"
    >
      {views.map((item) => {
        const current = item.key === view;
        return (
          <Button
            key={item.key}
            variant="ghost"
            size="sm"
            accessibilityState={{ selected: current }}
            onPress={() => {
              if (current) return;
              haptic("selection");
              onChange(item.key);
            }}
            // The web's sidebar item marks the current view; no native variant has it yet.
            className={cn(current && "bg-row-selected")}
          >
            <Icon
              as={item.icon}
              className={cn(
                "size-4",
                current ? "text-row-selected-foreground" : "text-muted-foreground",
              )}
            />
            <Text
              className={cn(
                "font-normal",
                current ? "text-row-selected-foreground" : "text-foreground",
              )}
            >
              {item.label}
            </Text>
          </Button>
        );
      })}
    </ScrollView>
  );
}

/**
 * The Files library: the root of a view, or one folder pushed on the stack. Search, the type
 * filter and the layout sit above the results; folders open as pushed screens.
 */
export function FilesBrowser({
  scope,
  view,
  folderId,
  onViewChange,
  onBack,
}: {
  scope: QueryScope;
  view: FilesView;
  folderId?: string;
  onViewChange?: (view: FilesView) => void;
  onBack?: () => void;
}) {
  const [search, setSearch] = useState("");
  const query = useDebounced(search.trim());
  const [kind, setKind] = useState<FilesKind | undefined>();
  const [choosingKind, setChoosingKind] = useState(false);
  const [uploadMenu, setUploadMenu] = useState(false);
  const [creating, setCreating] = useState(false);
  const layout = useDevicePreference(filesLayout);
  const list = useInfiniteQuery(filesQueries.list(scope, { folderId, view, query, kind }));
  const folder = useQuery(filesQueries.record(scope, folderId));
  const write = useFilesWrite(scope);
  const uploads = useFileUploads(scope, folderId);
  const actions = useFileActions();
  const canEdit = !folderId || atLeast(folder.data?.level, "edit");
  const title = folderId
    ? (folder.data?.name ?? "Folder")
    : (views.find((item) => item.key === view)?.label ?? "All files");

  const upload = (pick: () => Promise<Parameters<typeof uploads.mutate>[0]>) => {
    const feedback = captureToast();
    void pick()
      .then((files) => {
        if (!files.length) return;
        uploads.mutate(files, {
          onSuccess: () => haptic("success"),
          onError: (error) => feedback.error(errorText(error, "Upload failed. Please try again.")),
        });
      })
      .catch(() => feedback.error("Couldn't open your files. Try again."));
  };
  const handlers: FileItemHandlers = {
    onOpen: (item) =>
      item.entityType === "file_folder" ? openFolder(item.entityId, view) : openFile(item.entityId),
    onDetails: (item) => openFile(item.entityId),
    onMenu: (item) => actions.open("menu", item),
    deleteAction: (item) =>
      fileCapabilities(item).canDelete
        ? { label: "Delete", icon: Trash2, onCommit: () => actions.open("delete", item) }
        : undefined,
  };
  const items = (pages: { items: LibraryRecord[] }[]) =>
    libraryOrder(pages.flatMap((page) => page.items));
  const pairs = (pages: { items: LibraryRecord[] }[]) => {
    const all = items(pages);
    return Array.from({ length: Math.ceil(all.length / 2) }, (_, index) =>
      all.slice(index * 2, index * 2 + 2),
    );
  };
  const empty = { title: "A place for your files", icon: Folder };
  const uploading = uploads.isPending;

  const headerActions = (
    <View className="flex-row items-center gap-2 pr-3">
      <Button
        variant="outline"
        size="sm"
        disabled={!canEdit}
        onPress={() => {
          write.create.reset();
          setCreating(true);
        }}
      >
        <Icon as={Plus} className="size-4 text-foreground" />
        <Text>New folder</Text>
      </Button>
      <Button
        size="sm"
        disabled={!canEdit || uploading}
        accessibilityLabel="Upload files"
        onPress={() => setUploadMenu(true)}
      >
        <Icon as={Upload} className="size-4 text-primary-foreground" />
        <Text>{uploading ? "Uploading…" : "Upload files"}</Text>
      </Button>
    </View>
  );

  return (
    <>
      {folderId ? (
        <>
          <ScreenHeader title={title} onBack={onBack} backLabel="Back to parent folder">
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel="Folder details"
              onPress={() => openFile(folderId)}
            >
              <Icon as={Info} className="size-5 text-foreground" />
            </Button>
          </ScreenHeader>
          <View className="flex-row justify-end pl-4 pt-3">{headerActions}</View>
        </>
      ) : (
        <>
          {onViewChange ? <ViewStrip view={view} onChange={onViewChange} /> : null}
          <View className="h-14 flex-row items-center gap-1 pl-4">
            <Text
              className="flex-1 text-xl font-semibold"
              numberOfLines={1}
              accessibilityRole="header"
            >
              {title}
            </Text>
            {headerActions}
          </View>
        </>
      )}
      <View className="gap-2 px-4 pb-4 pt-3">
        <Input
          value={search}
          onChangeText={setSearch}
          placeholder="Search files and folders"
          accessibilityLabel="Search files"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
        />
        <View className="flex-row items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            accessibilityLabel={`File type: ${kinds.find((item) => item.value === (kind ?? "all"))?.label}`}
            onPress={() => setChoosingKind(true)}
          >
            <Text className="font-normal">
              {kinds.find((item) => item.value === (kind ?? "all"))?.label}
            </Text>
            <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
          </Button>
          <View className="flex-1" />
          <View className="w-60">
            <SegmentedControl
              accessibilityLabel="File layout"
              value={layout}
              options={layouts}
              onValueChange={filesLayout.write}
            />
          </View>
        </View>
        {uploads.progress ? (
          <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
            {`Uploading ${Math.min(uploads.progress.done + 1, uploads.progress.total)} of ${uploads.progress.total}.`}
          </Text>
        ) : null}
        {uploads.error ? <MutationError error={uploads.error} /> : null}
      </View>
      <View className="flex-1">
        {layout === "grid" ? (
          <PagedList
            key="grid"
            query={list}
            items={pairs}
            keyOf={(row) => row.map((item) => item.entityId).join(":")}
            noun="files"
            empty={empty}
            renderItem={(row) => (
              <View className="flex-row gap-3 px-4 pb-3">
                {row.map((item) => (
                  <View key={item.entityId} className="flex-1">
                    <FileTile scope={scope} item={item} handlers={handlers} />
                  </View>
                ))}
                {row.length === 1 ? <View className="flex-1" /> : null}
              </View>
            )}
          />
        ) : (
          <PagedList
            key="list"
            query={list}
            items={items}
            keyOf={(item) => item.entityId}
            noun="files"
            empty={empty}
            renderItem={(item) => <FileRow item={item} handlers={handlers} />}
          />
        )}
      </View>
      {choosingKind ? (
        <PickerSheet
          title="File type"
          choices={kinds.map((item) => ({ value: item.value, label: item.label }))}
          value={kind ?? "all"}
          onSelect={(value) => setKind(value === "all" ? undefined : value)}
          onClose={() => setChoosingKind(false)}
        />
      ) : null}
      {uploadMenu ? (
        <ActionSheet
          title="Upload files"
          onClose={() => setUploadMenu(false)}
          actions={[
            { label: "Choose files", onPress: () => upload(pickDocuments) },
            { label: "Choose photos", onPress: () => upload(pickPhotos) },
          ]}
        />
      ) : null}
      {creating ? (
        <FileNameSheet
          pending={write.create.isPending}
          error={write.create.error}
          onClose={() => setCreating(false)}
          onSave={(name) =>
            write.create.mutate(
              { requestId: newRequestId(), name, parentFolderId: folderId ?? null },
              {
                onSuccess: (created) => {
                  setCreating(false);
                  openFolder(created.entityId, view);
                },
              },
            )
          }
        />
      ) : null}
      <FileActionSheets
        scope={scope}
        actions={actions}
        onDetails={(record) => openFile(record.entityId)}
        onOpenFolder={(id) => openFolder(id)}
      />
    </>
  );
}
