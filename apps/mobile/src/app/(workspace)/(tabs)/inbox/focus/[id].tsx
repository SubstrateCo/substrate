import { FocusDetailScreen } from "@/components/inbox/focus-detail";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";

export default function FocusDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <FocusDetailScreen id={firstParam(id) ?? ""} />;
}
