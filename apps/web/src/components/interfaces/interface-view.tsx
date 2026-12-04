import { interfaceRegistry } from "./catalog/registry";
import { useInterfaceRuntime } from "./use-interface-runtime";
import type { InterfaceDetail } from "@/api/interfaces/requests";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Button } from "@/components/ui/button";
import {
  ActionProvider,
  Renderer,
  StateProvider,
  ValidationProvider,
  VisibilityProvider,
  useActions,
  type Spec,
} from "@json-render/react";
import { TriangleAlert } from "lucide-react";

/** A confirmation the spec asked for before an action, in the app's own dialog. */
function ActionConfirmation() {
  const { pendingConfirmation, confirm, cancel } = useActions();
  const request = pendingConfirmation?.action.confirm;
  if (!request) return null;
  return (
    <ConfirmDialog
      title={request.title}
      description={request.message}
      confirmLabel={request.confirmLabel ?? "Continue"}
      cancelLabel={request.cancelLabel}
      destructive={request.variant === "danger"}
      onConfirm={confirm}
      onClose={cancel}
    />
  );
}

/**
 * Renders one interface version and runs its scripts on this device. Mount it with a key per
 * version so a new version starts from its own state.
 */
export function InterfaceView({
  organizationId,
  detail,
}: {
  organizationId: string;
  detail: InterfaceDetail;
}) {
  const { store, handlers, run, refresh } = useInterfaceRuntime(organizationId, detail);
  // SAFETY: the server accepted this spec only after checking it against the component catalog.
  const spec = detail.definition.spec as Spec;
  return (
    <div className="@container flex min-w-0 flex-col gap-4" aria-busy={run.running > 0}>
      {run.error && (
        <InlineNotice
          icon={TriangleAlert}
          tone="warning"
          action={
            <Button size="sm" variant="outline" onClick={() => void refresh()}>
              Try again
            </Button>
          }
        >
          {run.error}
        </InlineNotice>
      )}
      <StateProvider store={store}>
        <VisibilityProvider>
          <ValidationProvider>
            <ActionProvider handlers={handlers}>
              <Renderer spec={spec} registry={interfaceRegistry} loading={run.running > 0} />
              <ActionConfirmation />
            </ActionProvider>
          </ValidationProvider>
        </VisibilityProvider>
      </StateProvider>
    </div>
  );
}
