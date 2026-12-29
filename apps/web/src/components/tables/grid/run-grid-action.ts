import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { toast } from "sonner";

export async function runGridAction(
  action: () => Promise<void>,
  fallback: string,
  onSettled: () => void,
) {
  try {
    await action();
  } catch (error) {
    toast.error(error instanceof Error ? actionErrorMessage(error, fallback) : fallback);
  } finally {
    onSettled();
  }
}
