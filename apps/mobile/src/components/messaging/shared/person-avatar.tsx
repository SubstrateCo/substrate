import { initials } from "@substrate/contracts/people/initials";

import { AVATAR_SIZES, type AvatarSize } from "./avatar-size";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Text } from "@/components/ui/text";
import { useProfilePicture } from "@/features/messaging/queries/files/use-profile-picture";

/**
 * A person's profile picture, with initials until it loads. Agents use `AgentFace`. `image` is
 * the API's picture path. Its bytes load through the authenticated byte route into a private
 * local file, because an image request to the path would follow its redirect to signed storage
 * with the session attached. Sizes and initials follow the web `PersonAvatar`.
 */
export function PersonAvatar({
  name,
  image,
  size = "md",
}: {
  name: string;
  image?: string | null;
  size?: AvatarSize;
}) {
  const uri = useProfilePicture(image);
  return (
    <Avatar
      alt={name}
      size={size === "sm" || size === "xs" ? size : "default"}
      className={AVATAR_SIZES[size].box}
    >
      {uri ? <AvatarImage source={{ uri }} /> : null}
      <AvatarFallback>
        <Text>{initials(name)}</Text>
      </AvatarFallback>
    </Avatar>
  );
}
