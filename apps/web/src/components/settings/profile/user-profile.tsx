import { useQuery } from "@tanstack/react-query";

import { Tag } from "@/components/feedback/badges/tag";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsCard, SettingsDetail } from "@/components/layout/settings-section";
import { PresenceSettings } from "@/components/presence/presence-settings";
import { NameSettingsCard } from "@/components/settings/name-settings-card";
import { PasswordSettings } from "@/components/settings/profile/password-settings";
import { PictureSettings } from "@/components/settings/profile/picture-settings";
import { pictureMutationProps } from "@/components/upload/picture-mutation-props";
import { resourceState } from "@/lib/resource-state";
import { useUpdateProfileName } from "@/queries/auth/profile";
import { sessionQueryOptions } from "@/queries/auth/session";
import { usePictureMutations } from "@/queries/files/mutations";
import { BadgeCheck, TriangleAlert } from "lucide-react";

export function UserProfile() {
  const session = useQuery({ ...sessionQueryOptions(), staleTime: Infinity });
  const pictureMutations = usePictureMutations({ kind: "avatar" });
  const rename = useUpdateProfileName();
  const resource = resourceState(session);
  const user = resource.data?.user;
  const organizationId = resource.data?.session.activeOrganizationId;
  return (
    <SettingsPanel title="Profile" description="How you appear to people in every workspace.">
      <SettingsCard>
        <div className="min-w-0 divide-y">
          <PictureSettings
            layout="row"
            state={resource.status}
            title="Profile picture"
            description="Shown next to your messages, tasks, and mentions."
            onRetry={() => void session.refetch()}
            kind="avatar"
            value={user?.image}
            name={user?.name}
            disabled={session.isPending}
            {...pictureMutationProps(pictureMutations)}
          />
          {user && (
            <>
              <NameSettingsCard
                id="profile-name"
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
              <SettingsDetail
                title="Email"
                description="You sign in with this address. Workspace invitations are sent here."
              >
                <div className="flex max-w-xl min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="min-w-0 text-sm font-medium wrap-anywhere">{user.email}</span>
                  {user.emailVerified ? (
                    <Tag tone="success" icon={<BadgeCheck aria-hidden="true" className="size-3" />}>
                      Verified
                    </Tag>
                  ) : (
                    <Tag
                      tone="warning"
                      icon={<TriangleAlert aria-hidden="true" className="size-3" />}
                    >
                      Not verified
                    </Tag>
                  )}
                </div>
              </SettingsDetail>
              <PasswordSettings />
              {organizationId && <PresenceSettings organizationId={organizationId} />}
            </>
          )}
        </div>
      </SettingsCard>
    </SettingsPanel>
  );
}
