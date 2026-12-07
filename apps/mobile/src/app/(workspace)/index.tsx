import { Redirect } from "expo-router";

/** The workspace opens on Chat. */
export default function WorkspaceIndex() {
  return <Redirect href="/messages" />;
}
