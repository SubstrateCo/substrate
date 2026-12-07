import { ScreenHeader, WorkspaceScreen } from "./screen";
import { EmptyState } from "@/features/records/ui/states";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import type { LucideIcon } from "lucide-react-native";

/**
 * A route whose screen mobile does not have yet: its header and an honest empty body. Replace the
 * body with the app's screen; keep the route file.
 */
export function AppPlaceholder({
  title,
  icon,
  back = false,
}: {
  title: string;
  icon?: LucideIcon;
  /** Shows Back. Tab roots have none; tapping the tab returns to them. */
  back?: boolean;
}) {
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen testID="app-placeholder">
      <ScreenHeader title={title} onBack={back ? () => navigation.back() : undefined} />
      <EmptyState
        icon={icon}
        title="Not on the phone yet"
        description={`${title} works in the web and desktop apps. It isn't available on the phone yet.`}
      />
    </WorkspaceScreen>
  );
}
