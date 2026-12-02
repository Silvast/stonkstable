import { useEffect, useState } from 'react';

const read = <T,>(key: string, fallback: () => T): T => {
  try {
    const raw = sessionStorage.getItem(key);
    return raw === null ? fallback() : (JSON.parse(raw) as T);
  } catch {
    return fallback();
  }
};

/**
 * useState that survives the component remounting or the tab reloading (phones
 * drop background tabs), for half-typed forms. Cleared when the tab closes.
 */
export function useSessionState<T>(key: string, initial: () => T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => read(key, initial));

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      // private mode or full storage: the form still works, it just isn't kept
    }
  }, [key, value]);

  return [value, setValue];
}
