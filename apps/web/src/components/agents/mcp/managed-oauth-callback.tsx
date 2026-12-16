import { RedirectUri } from "./form-fields";

export function ManagedOAuthCallback({ id }: { id: string }) {
  return (
    <RedirectUri
      id={id}
      uri="/api/v1/mcp-connections/oauth/browser-callback"
      description="Prepend your public server origin, not the desktop origin."
    />
  );
}
