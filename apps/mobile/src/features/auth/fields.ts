/** Field checks with the web form's copy (`nativeValidationMessage`). */
export function emailError(value: string): string | undefined {
  const email = value.trim();
  if (!email) return "Enter your email address.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return "Enter a complete email address, like name@company.com.";
  return undefined;
}

export function newPasswordError(value: string, missingMessage: string): string | undefined {
  if (!value) return missingMessage;
  if (value.length < 8) return "Use at least 8 characters.";
  return undefined;
}

export function requiredError(value: string, missingMessage: string): string | undefined {
  return value.trim() ? undefined : missingMessage;
}

/** The form's field errors, or undefined when every field is valid. */
export function formErrors<T extends string>(checks: Record<T, string | undefined>) {
  return Object.values(checks).some(Boolean) ? checks : undefined;
}
