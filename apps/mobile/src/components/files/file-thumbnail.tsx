import type { LibraryRecord } from "@substrate/contracts/files/library";
import { hasThumbnail } from "@substrate/contracts/files/presentation";

import { View } from "react-native";

import { fileIcon } from "./file-icon";
import { Icon } from "@/components/ui/icon";
import { Image } from "@/components/ui/image";
import { useFileImage } from "@/features/files/use-file-image";
import type { QueryScope } from "@/queries/keys";

/** A tile's 4:3 preview: an image file's own picture, otherwise its icon on the inset surface. */
export function FileThumbnail({ scope, item }: { scope: QueryScope; item: LibraryRecord }) {
  const image = useFileImage(scope, hasThumbnail(item) ? item.entityId : undefined);
  return (
    <View className="aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md bg-inset">
      {image.uri ? (
        <Image source={{ uri: image.uri }} accessible={false} className="size-full" />
      ) : (
        <Icon as={fileIcon(item)} className="size-8 text-muted-foreground" />
      )}
    </View>
  );
}
