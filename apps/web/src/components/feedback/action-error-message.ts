import { apiErrorMessage } from "@substrate/contracts/http-result";

export function actionErrorMessage(error: Error, fallback?: string) {
  return apiErrorMessage(error, fallback);
}
