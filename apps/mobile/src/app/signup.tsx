import { AppPlaceholder } from "@/components/workspace/app-placeholder";
import { UserPlus } from "lucide-react-native";

/** Account sign-up. Links do not open it yet; the sign-in screen does not offer it. */
export default function SignupRoute() {
  return <AppPlaceholder title="Create an account" icon={UserPlus} back />;
}
