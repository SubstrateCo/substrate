import { AppPlaceholder } from "@/components/workspace/app-placeholder";
import { Share2 } from "lucide-react-native";

/** A conversation sharing invitation from another workspace. */
export default function AcceptSharingRoute() {
  return <AppPlaceholder title="Sharing invitation" icon={Share2} back />;
}
