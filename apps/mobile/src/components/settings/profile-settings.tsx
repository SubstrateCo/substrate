import { useMutation } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { ConfirmDialog } from "./confirm-dialog";
import { NameSetting } from "./name-setting";
import { PictureSettings } from "./picture-settings";
import { SettingsBlock, SettingsPage } from "./settings-page";
import { authClient } from "@/api/auth-client";
import { FormMessage } from "@/components/layout/form-message";
import { Icon } from "@/components/ui/icon";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { authChecked } from "@/features/auth/result";
import { refreshSessionUser, usePictureMutations } from "@/features/settings/pictures";
import {
  usePresencePreferences,
  useUpdatePresencePreferences,
} from "@/features/settings/presence-preferences";
import { useWorkspace } from "@/features/workspace/context";
import { cn } from "@/lib/utils";
import { BadgeCheck, TriangleAlert } from "lucide-react-native";

function useUpdateProfileName() {
  return useMutation({
    mutationFn: async (name: string) => {
      authChecked(await authClient.updateUser({ name }));
      await refreshSessionUser();
    },
  });
}

function VerifiedTag({ verified }: { verified: boolean }) {
  return (
    <View
      className={cn(
        "flex-row items-center gap-1 rounded-md px-1.5 py-0.5",
        verified ? "bg-success/10" : "bg-warning/10",
      )}
    >
      <Icon
        as={verified ? BadgeCheck : TriangleAlert}
        className={cn("size-3", verified ? "text-success" : "text-warning-text")}
      />
      <Text className={cn("text-xs font-medium", verified ? "text-success" : "text-warning-text")}>
        {verified ? "Verified" : "Not verified"}
      </Text>
    </View>
  );
}

/** Presence sharing in this workspace, as the web `PresenceSettings`. */
function PresenceSettings() {
  const workspace = useWorkspace();
  const preferences = usePresencePreferences(workspace);
  const update = useUpdatePresencePreferences(workspace);
  const [confirmPartner, setConfirmPartner] = useState(false);
  const data = preferences.data;
  return (
    <SettingsBlock title="Presence" description={workspace.name}>
      {data ? (
        <View className="-mx-4">
          <SettingsRow
            label="Share presence"
            trailing={
              <Switch
                checked={data.sharing}
                disabled={update.isPending}
                accessibilityLabel="Share presence"
                onCheckedChange={(sharing) => update.mutate({ sharing })}
              />
            }
          />
          <SettingsRow
            label="With channel partners"
            disabled={!data.sharing}
            trailing={
              <Switch
                checked={data.partnerSharing}
                disabled={update.isPending || !data.sharing}
                accessibilityLabel="With channel partners"
                onCheckedChange={(partnerSharing) =>
                  partnerSharing ? setConfirmPartner(true) : update.mutate({ partnerSharing })
                }
              />
            }
          />
        </View>
      ) : (
        <Text role="status" className="text-sm text-muted-foreground">
          {preferences.isError ? "Presence settings unavailable." : "Loading presence."}
        </Text>
      )}
      <FormMessage error={update.error} errorDescription="Could not save presence settings." />
      {confirmPartner ? (
        <ConfirmDialog
          title="Share presence with channel partners?"
          description="People in other workspaces can see your presence while they share a channel with you."
          confirmLabel="Share presence"
          pending={update.isPending}
          error={update.error}
          onClose={() => setConfirmPartner(false)}
          onConfirm={() =>
            update.mutate({ partnerSharing: true }, { onSuccess: () => setConfirmPartner(false) })
          }
        />
      ) : null}
    </SettingsBlock>
  );
}

/** How the person appears in every workspace, as the web `UserProfile`. */
export function ProfileSettings() {
  const session = authClient.useSession();
  const user = session.data?.user;
  const pictures = usePictureMutations("avatar");
  const rename = useUpdateProfileName();
  return (
    <SettingsPage title="Profile" description="How you appear to people in every workspace.">
      <SettingsSection>
        <PictureSettings
          kind="avatar"
          title="Profile picture"
          description="Shown next to your messages, tasks, and mentions."
          value={user?.image}
          name={user?.name}
          mutations={pictures}
        />
        {user ? (
          <NameSetting
            title="Name"
            description="Your full name or the name your team knows you by."
            label="Full name"
            missingMessage="Enter your name."
            value={user.name}
            pending={rename.isPending}
            error={rename.error}
            errorDescription="We couldn’t save your name. Please try again."
            onSave={(name, onSaved) => {
              rename.reset();
              rename.mutate(name, { onSuccess: onSaved });
            }}
          />
        ) : null}
        {user ? (
          <SettingsBlock
            title="Email"
            description="You sign in with this address. Workspace invitations are sent here."
          >
            <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
              <Text className="shrink text-sm font-medium">{user.email}</Text>
              <VerifiedTag verified={user.emailVerified} />
            </View>
          </SettingsBlock>
        ) : null}
        <PresenceSettings />
      </SettingsSection>
    </SettingsPage>
  );
}
