import type { Match } from '../../shared/types';

export type Status = 'idle' | 'checking' | 'done' | 'error';

export interface CardState {
  match: Match;
  rect: DOMRect;
  word: string;
}

export interface UIState {
  /** Rect of the active editor; null hides the badge. */
  anchor: DOMRect | null;
  status: Status;
  error: string;
  matches: Match[];
  text: string;
  summaryOpen: boolean;
  card: CardState | null;
}

export interface UIActions {
  apply(match: Match, replacement: string): void;
  fixAll(): void;
  ignoreRule(match: Match): void;
  addToDictionary(word: string): void;
  openCard(match: Match): void;
  closeCard(): void;
  cardHover(inside: boolean): void;
  toggleSummary(): void;
}

export interface Store<T> {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
