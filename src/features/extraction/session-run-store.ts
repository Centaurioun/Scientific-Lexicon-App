import type { CurationCartState } from '@/application/curation-cart';
import type { ExtractionRun } from '@/domain/extraction';

/**
 * Strictly RAM-only session store for the active extraction run and staged curation cart.
 * Cleared automatically on browser reload or explicit user Clear action.
 * Never persists raw source text to localStorage, sessionStorage, URLs, or IndexedDB.
 */
let currentSessionRun: ExtractionRun | null = null;
let currentSessionCurationCart: CurationCartState | null = null;

export function getSessionExtractionRun(): ExtractionRun | null {
  return currentSessionRun;
}

export function setSessionExtractionRun(run: ExtractionRun | null): void {
  currentSessionRun = run;
  if (!run) {
    currentSessionCurationCart = null;
  }
}

export function getSessionCurationCart(): CurationCartState | null {
  return currentSessionCurationCart;
}

export function setSessionCurationCart(cart: CurationCartState | null): void {
  currentSessionCurationCart = cart;
}

export function clearSessionExtractionRun(): void {
  currentSessionRun = null;
  currentSessionCurationCart = null;
}
