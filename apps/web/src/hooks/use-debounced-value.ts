import { useEffect, useState } from "react";

/** The value after it has stayed the same for `ms`. Compares with `Object.is`. */
export function useDebouncedValue<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timeout = setTimeout(() => setSettled(() => value), ms);
    return () => clearTimeout(timeout);
  }, [value, ms]);
  return settled;
}
