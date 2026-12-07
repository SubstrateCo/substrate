import { AppPlaceholder } from "@/components/workspace/app-placeholder";
import { Search } from "lucide-react-native";

/** Workspace search, presented over the current tab. */
export default function SearchRoute() {
  return <AppPlaceholder title="Search" icon={Search} back />;
}
