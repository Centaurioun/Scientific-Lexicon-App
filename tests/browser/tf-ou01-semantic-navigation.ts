// Test-only Next navigation seam. Never imported by production routes.
import React, { useSyncExternalStore } from 'react';

let pathname = '/settings';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const getPathname = () => pathname;
const router = {
  push(next: string) {
    pathname = next;
    for (const fn of listeners) fn();
  },
};
export function usePathname() {
  return useSyncExternalStore(subscribe, getPathname, getPathname);
}
export function useRouter() { return router; }
export default function Link(props: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return React.createElement('a', props);
}
