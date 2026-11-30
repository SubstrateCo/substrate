export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue | undefined };

/**
 * JSON with object keys sorted by UTF-16 code units at every level and no whitespace.
 * Undefined object fields are left out, so equal parsed values always produce equal text.
 * Request fingerprints and proposal action hashes are the SHA-256 of this text.
 */
export function canonicalJson(value: JsonValue): string {
  const keys = new Set<string>();
  JSON.stringify(value, (key, field: JsonValue | undefined) => {
    if (field === Infinity || field === -Infinity || Number.isNaN(field))
      throw new TypeError("canonicalJson accepts finite numbers only");
    // A property list reads keys through the prototype, so `__proto__` would appear in every object.
    if (key === "__proto__") throw new TypeError("canonicalJson does not accept __proto__ keys");
    keys.add(key);
    return field;
  });
  // A property list writes each object's own keys in list order and leaves arrays unchanged.
  return JSON.stringify(value, [...keys].sort());
}
