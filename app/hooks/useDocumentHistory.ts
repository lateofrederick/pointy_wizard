'use client';

import { useCallback, useReducer } from 'react';

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export type HistoryAction<T> =
  | { type: 'SET'; update: T | ((prev: T) => T); maxDepth: number }
  | { type: 'SET_QUIETLY'; update: T | ((prev: T) => T) }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'RESET'; initial: T };

export function historyReducer<T>(
  state: HistoryState<T>,
  action: HistoryAction<T>,
  isEqual?: (a: T, b: T) => boolean,
): HistoryState<T> {
  switch (action.type) {
    case 'SET': {
      const next =
        typeof action.update === 'function'
          ? (action.update as (prev: T) => T)(state.present)
          : action.update;

      // Only push snapshots on meaningful document changes (ignore identical state)
      const areEqual = isEqual ? isEqual(next, state.present) : next === state.present;
      if (areEqual) {
        return state;
      }

      const maxDepth = action.maxDepth;
      const newPast = [...state.past, state.present].slice(-maxDepth);

      return {
        past: newPast,
        present: next,
        future: [],
      };
    }

    case 'SET_QUIETLY': {
      const next =
        typeof action.update === 'function'
          ? (action.update as (prev: T) => T)(state.present)
          : action.update;

      const areEqual = isEqual ? isEqual(next, state.present) : next === state.present;
      if (areEqual) {
        return state;
      }

      return {
        ...state,
        present: next,
      };
    }

    case 'UNDO': {
      if (state.past.length === 0) {
        return state;
      }

      const previous = state.past[state.past.length - 1];
      const newPast = state.past.slice(0, -1);

      return {
        past: newPast,
        present: previous,
        future: [state.present, ...state.future],
      };
    }

    case 'REDO': {
      if (state.future.length === 0) {
        return state;
      }

      const next = state.future[0];
      const newFuture = state.future.slice(1);
      const maxDepth = 50;
      const newPast = [...state.past, state.present].slice(-maxDepth);

      return {
        past: newPast,
        present: next,
        future: newFuture,
      };
    }

    case 'RESET': {
      return {
        past: [],
        present: action.initial,
        future: [],
      };
    }

    default:
      return state;
  }
}

export interface UseDocumentHistoryOptions<T> {
  maxDepth?: number;
  isEqual?: (a: T, b: T) => boolean;
}

export interface DocumentHistory<T> {
  state: T;
  present: T;
  past: T[];
  future: T[];
  set: (update: T | ((prev: T) => T)) => void;
  setQuietly: (update: T | ((prev: T) => T)) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  reset: (initial: T) => void;
}

const DEFAULT_MAX_DEPTH = 50;

/**
 * Clean, atomic undo/redo history stack for document state.
 *
 * Tracks past, present, and future snapshots with a configurable maxDepth (default 50).
 * Updates are atomic via useReducer, preventing stale closures and unnecessary re-renders.
 */
export function useDocumentHistory<T>(
  initial: T,
  options?: UseDocumentHistoryOptions<T>,
): DocumentHistory<T> {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const isEqual = options?.isEqual;

  const [history, dispatch] = useReducer(
    (state: HistoryState<T>, action: HistoryAction<T>) =>
      historyReducer(state, action, isEqual),
    {
      past: [],
      present: initial,
      future: [],
    },
  );

  const set = useCallback(
    (update: T | ((prev: T) => T)) => {
      dispatch({ type: 'SET', update, maxDepth });
    },
    [maxDepth],
  );

  const setQuietly = useCallback((update: T | ((prev: T) => T)) => {
    dispatch({ type: 'SET_QUIETLY', update });
  }, []);

  const undo = useCallback(() => {
    dispatch({ type: 'UNDO' });
  }, []);

  const redo = useCallback(() => {
    dispatch({ type: 'REDO' });
  }, []);

  const reset = useCallback((newInitial: T) => {
    dispatch({ type: 'RESET', initial: newInitial });
  }, []);

  return {
    state: history.present,
    present: history.present,
    past: history.past,
    future: history.future,
    set,
    setQuietly,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    reset,
  };
}
