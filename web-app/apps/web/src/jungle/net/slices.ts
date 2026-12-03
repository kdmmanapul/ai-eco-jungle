import { useCallback, useSyncExternalStore } from "react";

/**
 * A handful of named values that React may subscribe to one at a time. The interface reads the jungle through these;
 * anything that changes many times a second (creatures, the camera) stays out of them and is read by the scene directly.
 * A value is replaced, never changed in place, so "did it change" is a comparison of references.
 */
export class Slices<T extends object> {
  private readonly listeners = new Map<keyof T, Set<() => void>>();

  constructor(private readonly state: T) {}

  get<K extends keyof T>(key: K): T[K] {
    return this.state[key];
  }

  set<K extends keyof T>(key: K, value: T[K]): void {
    if (Object.is(this.state[key], value)) return;
    this.state[key] = value;
    const set = this.listeners.get(key);
    if (set) for (const listener of [...set]) listener();
  }

  subscribe(key: keyof T, listener: () => void): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }
}

/** Re-renders the component when this one value is replaced. */
export function useSlice<T extends object, K extends keyof T>(slices: Slices<T>, key: K): T[K] {
  const subscribe = useCallback((listener: () => void) => slices.subscribe(key, listener), [slices, key]);
  const read = useCallback(() => slices.get(key), [slices, key]);
  return useSyncExternalStore(subscribe, read, read);
}
