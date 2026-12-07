import { initials } from "@substrate/contracts/people/initials";

import { useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { SettingsBlock } from "./settings-page";
import { FormMessage } from "@/components/layout/form-message";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Image } from "@/components/ui/image";
import { Text } from "@/components/ui/text";
import { useProfilePicture } from "@/features/messaging/queries/files/use-profile-picture";
import type { PictureKind, usePictureMutations } from "@/features/settings/pictures";
import { captureToast } from "@/lib/toast";
import * as ImagePicker from "expo-image-picker";
import { ImageIcon, Trash2 } from "lucide-react-native";

const maxBytes = 5 * 1024 * 1024;
const accepted = ["image/jpeg", "image/png", "image/webp"];

function Preview({
  kind,
  value,
  name,
}: {
  kind: PictureKind;
  value?: string | null;
  name?: string;
}) {
  const uri = useProfilePicture(value);
  const fallback = name?.trim() ? (
    <Text className="text-lg font-medium text-muted-foreground">{initials(name)}</Text>
  ) : (
    <Icon as={ImageIcon} className="size-7 text-muted-foreground" />
  );
  if (kind === "avatar")
    return (
      <Avatar alt="Profile picture" className="size-16">
        {uri ? <AvatarImage source={{ uri }} /> : null}
        <AvatarFallback>{fallback}</AvatarFallback>
      </Avatar>
    );
  return (
    <View className="size-16 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
      {uri ? (
        <Image
          source={{ uri }}
          contentFit="contain"
          className="size-full"
          accessibilityLabel="Organization logo"
        />
      ) : (
        fallback
      )}
    </View>
  );
}

/**
 * A profile picture or workspace logo, as the web `PictureSettings`: the current picture, then
 * choose a new one from the photo library, cropped square by the system, or remove it.
 */
export function PictureSettings({
  kind,
  title,
  description,
  value,
  name,
  mutations,
}: {
  kind: PictureKind;
  title: string;
  description: string;
  value?: string | null;
  name?: string;
  mutations: ReturnType<typeof usePictureMutations>;
}) {
  const { upload, remove } = mutations;
  const [choiceError, setChoiceError] = useState<string>();
  const busy = upload.isPending || remove.isPending;
  const choose = async () => {
    setChoiceError(undefined);
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    const asset = picked.canceled ? undefined : picked.assets[0];
    if (!asset) return;
    const mimeType = asset.mimeType ?? "image/jpeg";
    if (!accepted.includes(mimeType)) {
      setChoiceError("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (asset.fileSize && asset.fileSize > maxBytes) {
      setChoiceError("Choose an image up to 5 MB.");
      return;
    }
    upload.mutate({ uri: asset.uri, mimeType, file: asset.file });
  };
  return (
    <SettingsBlock title={title} description={description}>
      <View className="flex-row items-center gap-4">
        <Preview kind={kind} value={value} name={name} />
        <View className="flex-1 flex-row flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            accessibilityState={{ busy: upload.isPending }}
            onPress={() => void choose()}
          >
            {upload.isPending ? <ActivityIndicator size="small" /> : null}
            <Text>{value ? "Replace picture" : "Choose picture"}</Text>
          </Button>
          {value ? (
            <Button
              variant="ghost"
              size="icon"
              disabled={busy}
              accessibilityLabel={remove.isPending ? "Removing picture." : "Remove picture"}
              onPress={() => {
                const feedback = captureToast();
                remove.mutate(undefined, {
                  onError: () =>
                    feedback.error("We couldn’t remove this picture. Please try again."),
                });
              }}
            >
              {remove.isPending ? (
                <ActivityIndicator size="small" />
              ) : (
                <Icon as={Trash2} className="size-4 text-destructive" />
              )}
            </Button>
          ) : null}
        </View>
      </View>
      <Text className="text-sm text-muted-foreground">JPEG, PNG, or WebP, up to 5 MB.</Text>
      <FormMessage
        error={choiceError ?? upload.error}
        errorDescription="We couldn’t upload this picture. Please try again."
      />
    </SettingsBlock>
  );
}
