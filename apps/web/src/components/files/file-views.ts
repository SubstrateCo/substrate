import { Files, UserRound, Users } from "lucide-react";

export const fileViews = [
  { key: "all", label: "All files", icon: Files, search: {} },
  { key: "mine", label: "My files", icon: UserRound, search: { view: "mine" } },
  { key: "shared", label: "Shared with me", icon: Users, search: { view: "shared" } },
] as const;
