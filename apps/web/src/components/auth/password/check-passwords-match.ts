export function checkPasswordsMatch(form: HTMLFormElement | null, revalidate = false) {
  const password = form?.elements.namedItem("password");
  const confirm = form?.elements.namedItem("confirm");
  if (!(password instanceof HTMLInputElement) || !(confirm instanceof HTMLInputElement)) return;
  confirm.setCustomValidity(
    confirm.value && confirm.value !== password.value ? "The passwords don’t match." : "",
  );
  if (revalidate) confirm.dispatchEvent(new Event("input", { bubbles: true }));
}
