import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Bell, BellOff } from "lucide-react";
import { toast } from "sonner";

/** Toggles follow state for a record or thread with a consistent bell icon and error toast. */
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
  onToggle: (next: boolean, options: { onError: (error: Error) => void }) => void;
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
      onClick={() =>
        onToggle(!following, {
          onError: (error) =>
            toast.error(actionErrorMessage(error, "Couldn’t change following. Try again.")),
        })
      }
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
