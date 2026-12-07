import type { PresencePreferences } from "@substrate/contracts/presence";
import {
  availabilityChange,
  availabilityChoice,
  availabilityChoiceSchema,
  type AvailabilityChoice,
} from "@substrate/contracts/presence/availability";

import { ActivityIndicator, View } from "react-native";

import { UserAvatar } from "./user-avatar";
import { FormMessage } from "@/components/layout/form-message";
import { ThemeControl } from "@/components/settings/theme-control";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { useSignOut } from "@/features/auth/use-auth-mutations";
import {
  ownPresence,
  type useUpdatePresencePreferences,
} from "@/features/settings/presence-preferences";
import { captureToast } from "@/lib/toast";
import { Building2, Check, ChevronDown, LogOut, Settings } from "lucide-react-native";

export const availabilityLabels: Record<AvailabilityChoice, string> = {
  automatic: "Automatic",
  hour: "Away for 1 hour",
  today: "Away for today",
  away: "Away until cleared",
  offline: "Appear offline",
};

function MenuRow({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: typeof Settings;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      pressScale={false}
      disabled={disabled}
      className="min-h-12 justify-start gap-3 px-3"
      onPress={onPress}
    >
      <Icon as={icon} className="size-4 text-muted-foreground" />
      <Text className="font-normal">{label}</Text>
    </Button>
  );
}

function Separator() {
  return <View className="mx-4 my-1 h-px bg-border" />;
}

/** The user menu's trigger: the person's avatar with their presence. */
export function UserMenuButton({
  name,
  image,
  preferences,
  onPress,
}: {
  name: string;
  image?: string | null;
  preferences: PresencePreferences | undefined;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="button"
      accessibilityLabel={`Signed in as ${name}`}
      className="size-12 items-center justify-center rounded-full"
      onPress={() => {
        haptic("selection");
        onPress();
      }}
      testID="user-menu"
    >
      <UserAvatar name={name} image={image} presence={ownPresence(preferences)} compact />
    </Pressable>
  );
}

/**
 * The user menu, as the web `UserMenu`: who is signed in, their availability, User settings,
 * Organization settings, the theme, and Sign out.
 */
export function UserMenuPage({
  name,
  image,
  workspaceName,
  preferences,
  preferencesError,
  update,
  signOut,
  onAvailability,
  onUserSettings,
  onOrganizationSettings,
  onSignedOut,
}: {
  name: string;
  image?: string | null;
  workspaceName: string;
  preferences: PresencePreferences | undefined;
  preferencesError: boolean;
  update: ReturnType<typeof useUpdatePresencePreferences>;
  signOut: ReturnType<typeof useSignOut>;
  onAvailability: () => void;
  onUserSettings: () => void;
  onOrganizationSettings: () => void;
  onSignedOut: () => void;
}) {
  const choice = preferences ? availabilityChoice(preferences) : undefined;
  return (
    <>
      <View className="flex-row items-center gap-2.5 px-5 pb-2">
        <UserAvatar
          name={name}
          image={image}
          presence={ownPresence(preferences)}
          className="size-8"
        />
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-medium" numberOfLines={1}>
            {name}
          </Text>
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {workspaceName}
          </Text>
        </View>
      </View>
      <Separator />
      <View className="gap-2 px-3">
        {choice ? (
          <Pressable
            role="button"
            pressScale={false}
            accessibilityLabel={`Availability, ${availabilityLabels[choice]}`}
            disabled={update.isPending}
            className="min-h-12 flex-row items-center gap-2 rounded-md px-2 active:bg-row-hover"
            onPress={onAvailability}
          >
            <Text className="flex-1 text-sm">{availabilityLabels[choice]}</Text>
            {update.isPending ? (
              <ActivityIndicator size="small" />
            ) : (
              <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
            )}
          </Pressable>
        ) : (
          <Text role="status" className="px-2 py-3 text-sm text-muted-foreground">
            {preferencesError ? "Availability unavailable" : "Loading availability."}
          </Text>
        )}
        <FormMessage error={update.error} errorDescription="Could not save availability." />
      </View>
      <Separator />
      <View className="px-2">
        <MenuRow icon={Settings} label="User settings" onPress={onUserSettings} />
        <MenuRow icon={Building2} label="Organization settings" onPress={onOrganizationSettings} />
      </View>
      <Separator />
      <View className="flex-row items-center justify-between gap-2 py-1 pl-5 pr-3">
        <Text className="text-sm text-muted-foreground">Theme</Text>
        <ThemeControl iconOnly />
      </View>
      <Separator />
      <View className="px-2 pb-2">
        <MenuRow
          icon={LogOut}
          label="Sign out"
          disabled={signOut.isPending}
          onPress={() => {
            const feedback = captureToast();
            signOut.mutate(undefined, {
              onSuccess: onSignedOut,
              onError: () => feedback.error("We couldn’t sign you out. Please try again."),
            });
          }}
        />
      </View>
    </>
  );
}

/** The availability choices, as the web user menu's select. */
export function AvailabilityPage({
  preferences,
  update,
  onChosen,
}: {
  preferences: PresencePreferences | undefined;
  update: ReturnType<typeof useUpdatePresencePreferences>;
  onChosen: () => void;
}) {
  const choice = preferences ? availabilityChoice(preferences) : undefined;
  return (
    <View className="px-2 pb-2">
      {availabilityChoiceSchema.options.map((value) => (
        <Button
          key={value}
          variant="ghost"
          pressScale={false}
          accessibilityState={{ selected: value === choice }}
          className="min-h-12 justify-start gap-3 px-3"
          onPress={() => {
            haptic("selection");
            onChosen();
            if (value !== choice) update.mutate(availabilityChange(value));
          }}
        >
          <Text className="flex-1 font-normal">{availabilityLabels[value]}</Text>
          {value === choice ? <Icon as={Check} className="size-4 text-primary" /> : null}
        </Button>
      ))}
    </View>
  );
}
