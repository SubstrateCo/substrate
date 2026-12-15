import { actionErrorMessage } from "../action-error-message";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { CircleAlert } from "lucide-react";

export function FormMessage({
  error,
  errorDescription,
}: {
  error?: Error | string | null;
  errorDescription?: string;
}) {
  if (!error) return null;
  const content = error instanceof Error ? actionErrorMessage(error, errorDescription) : error;
  return (
    <Alert variant="destructive" presentation="inline" role="alert">
      <CircleAlert className="text-destructive" />
      <AlertDescription className="min-w-0 wrap-break-word">{content}</AlertDescription>
    </Alert>
  );
}
