import { apiErrorMessage } from "@/api/error-message";

export function actionErrorMessage(
  error: Error,
  fallback = "We couldn’t complete this action. Please try again.",
): string {
  return apiErrorMessage(error, fallback);
}
