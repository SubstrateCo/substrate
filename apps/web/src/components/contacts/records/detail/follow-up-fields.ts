import { toFollowUpFields } from "@substrate/contracts/contacts/follow-up-forms";

export function followUpFields(
  value: Parameters<typeof toFollowUpFields>[0],
  writable: (id: string) => boolean,
) {
  const { description, dueDate, ...required } = toFollowUpFields(value);
  if (
    !writable("title") ||
    (!writable("dueDate") && dueDate) ||
    (!writable("description") && value.description)
  )
    return;
  return {
    ...required,
    ...(writable("dueDate") && { dueDate }),
    ...(writable("description") && { description }),
  };
}
