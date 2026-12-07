import type { LibraryRecord } from "@substrate/contracts/files/library";
import { fileSize } from "@substrate/contracts/files/presentation";
import { formatRelativeTime } from "@substrate/contracts/format/date";

import { View } from "react-native";

import { fileIcon } from "./file-icon";
import { FileThumbnail } from "./file-thumbnail";
import { SwipeableRow, type SwipeAction } from "@/components/gestures/swipeable-row";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { QueryScope } from "@/queries/keys";
import { Info, LockKeyhole } from "lucide-react-native";

export type FileItemHandlers = {
  /** A folder opens; a file opens its details. */
  onOpen: (item: LibraryRecord) => void;
  onDetails: (item: LibraryRecord) => void;
  /** The long-press menu. */
  onMenu: (item: LibraryRecord) => void;
  /** The swipe-left action, when the person may delete the item. */
  deleteAction: (item: LibraryRecord) => SwipeAction | undefined;
};

export function fileMeta(item: LibraryRecord) {
  return `${item.entityType === "file_folder" ? "Folder" : fileSize(item.size)} · ${formatRelativeTime(item.updatedAt)}`;
}

/** A tap opens the item; a hold, or the screen reader's action, opens its menu. */
function pressProps(item: LibraryRecord, handlers: FileItemHandlers) {
  return {
    accessibilityRole: "button" as const,
    accessibilityLabel: item.name,
    accessibilityHint: fileMeta(item),
    accessibilityActions: [{ name: "longpress", label: "More actions" }],
    onAccessibilityAction: () => handlers.onMenu(item),
    onPress: () => handlers.onOpen(item),
    onLongPress: () => {
      haptic("longPress");
      handlers.onMenu(item);
    },
  };
}

/** A row of the list layout, as the web's phone row: icon, name, size or Folder, and time. */
export function FileRow({ item, handlers }: { item: LibraryRecord; handlers: FileItemHandlers }) {
  return (
    <View className="px-4 pb-3">
      <SwipeableRow
        swipeRight={{ label: "Details", icon: Info, onCommit: () => handlers.onDetails(item) }}
        swipeLeft={handlers.deleteAction(item)}
      >
        <Pressable
          {...pressProps(item, handlers)}
          className="flex-row items-center gap-2.5 rounded-lg border border-border bg-surface px-6 py-5"
        >
          <Icon as={fileIcon(item)} className="size-4 text-foreground" />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-sm font-medium" numberOfLines={1}>
              {item.name}
            </Text>
            <Text className="text-sm text-muted-foreground" numberOfLines={1}>
              {fileMeta(item)}
            </Text>
          </View>
          <Icon as={LockKeyhole} className="size-4 text-muted-foreground" />
        </Pressable>
      </SwipeableRow>
    </View>
  );
}

/** A tile of the thumbnail layout. Image files show a preview of their content. */
export function FileTile({
  scope,
  item,
  handlers,
}: {
  scope: QueryScope;
  item: LibraryRecord;
  handlers: FileItemHandlers;
}) {
  return (
    <Pressable
      {...pressProps(item, handlers)}
      className="gap-2 rounded-lg border border-border bg-surface p-3"
    >
      <FileThumbnail scope={scope} item={item} />
      <View className="min-w-0 flex-row items-center gap-2">
        <Icon as={fileIcon(item)} className="size-4 text-muted-foreground" />
        <Text className="flex-1 text-sm font-medium" numberOfLines={1}>
          {item.name}
        </Text>
      </View>
      <Text className="text-xs text-muted-foreground" numberOfLines={1}>
        {fileMeta(item)}
      </Text>
      {/* The web's row actions sit on the preview's corner on a surface chip. */}
      <View className="absolute right-4 top-4 rounded-md bg-surface shadow-sm">
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={`Details for ${item.name}`}
          onPress={() => handlers.onDetails(item)}
        >
          <Icon as={Info} className="size-4 text-foreground" />
        </Button>
      </View>
    </Pressable>
  );
}
