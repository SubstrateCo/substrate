import { IconAction } from "@/components/feedback/actions/icon-action";
import { Bell, BellOff } from "lucide-react";

/** Toggles follow state for a record or thread with a consistent bell icon. */
export function FollowAction({
  following,
  pending,
  onToggle,
  followLabel = "Follow",
  unfollowLabel = "Unfollow",
  labelled = false,
}: {
  following: boolean;
  pending: boolean;
  onToggle: (next: boolean) => void;
  followLabel?: string;
  unfollowLabel?: string;
  labelled?: boolean;
}) {
  const label = following ? unfollowLabel : followLabel;
  const icon = following ? <BellOff /> : <Bell />;
  return (
    <IconAction
      label={label}
      size={labelled ? "sm" : "icon-sm"}
      aria-pressed={following}
      disabled={pending}
      onClick={() => onToggle(!following)}
    >
      {labelled ? (
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap.
        <span className="flex w-full min-w-0 items-center gap-[inherit]">
          {icon}
          {label}
        </span>
      ) : (
        icon
      )}
    </IconAction>
  );
}
