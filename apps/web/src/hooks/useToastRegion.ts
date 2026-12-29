import { useSyncExternalStore } from 'react';

/** The page has one, and each open dialog. The last one opened is on top. */
const regions: HTMLElement[] = [];
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const getTopRegion = (): HTMLElement | undefined => regions[regions.length - 1];

/** A ref callback. */
export const registerToastRegion = (region: HTMLElement | null) => {
  // React calls the cleanup instead of passing null.
  if (!region) return;
  regions.push(region);
  listeners.forEach((listener) => listener());
  return () => {
    regions.splice(regions.indexOf(region), 1);
    listeners.forEach((listener) => listener());
  };
};

/** Where toasts show: an open dialog makes everything outside of it inert. */
export const useToastRegion = () =>
  useSyncExternalStore(subscribe, getTopRegion);
