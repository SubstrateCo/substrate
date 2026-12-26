import { authError } from "@substrate/contracts/auth/error";

type AuthResultError = { message?: string; code?: string; status?: number } | null;

export function unwrap<T>(result: { data: T; error: AuthResultError }): NonNullable<T> {
  if (result.error) throw authError(result.error);
  if (result.data == null) throw new Error("No data was returned. Please try again.");
  return result.data;
}

export async function unwrapVoid(promise: Promise<{ error: AuthResultError }>): Promise<void> {
  const result = await promise;
  if (result.error) throw authError(result.error);
}
