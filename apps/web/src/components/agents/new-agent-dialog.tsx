import { useNewAgentWizard } from "./create/new-agent-wizard";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";

/** Creates an agent in three steps: the harness, then one of its models, then the details. */
export function NewAgentDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const createFocus = useFocusReturn();
  const wizard = useNewAgentWizard((id) => {
    toast.success("Agent created.");
    onCreated(id);
  });
  const { pending } = wizard;
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus: createFocus.restore });
  return (
    <Dialog {...modal.root}>
      <DialogContent size="lg" {...modal.content}>
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>{wizard.description}</DialogDescription>
          <div className="mt-3">{wizard.stepList}</div>
        </DialogHeader>
        <form {...wizard.formProps}>
          <DialogBody>{wizard.fields}</DialogBody>
          <DialogFooter className="sm:justify-between">
            <div>{wizard.back}</div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
                Cancel
              </Button>
              {wizard.submit}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
