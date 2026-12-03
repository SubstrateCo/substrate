/** Sets a field's value, and revalidates it while it shows an error. */
export function changeField<T>(
  field: {
    handleChange: (value: T) => void;
    state: { meta: { isValid: boolean } };
    validate: (cause: "blur") => void;
  },
  value: T,
) {
  field.handleChange(value);
  if (!field.state.meta.isValid) field.validate("blur");
}
