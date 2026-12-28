/**
 * useUltraHistory Hook (v4.0)
 * StrictMode-safe Undo/Redo history for persisted state (optional custom storage & history persistence)
 */

import { useCallback, useRef, useState } from 'react';
import { useUltraStore } from './useUltraStore';
import { defaultStorage, type StorageEngine } from '../storage';

export interface UltraHistoryOptions {
  /** Maximum number of past states to keep. Default: 20 */
  maxHistory?: number;
  /** Optional custom storage instance */
  storage?: StorageEngine;
  /** Persist undo/redo stacks alongside the key. Default: false */
  persistHistory?: boolean;
}

interface HistoryState<T> {
  past: T[];
  future: T[];
}

export function useUltraHistory<T>(
  key: string,
  initialValue: T,
  options: UltraHistoryOptions = {}
) {
  const {
    maxHistory = 20,
    storage = defaultStorage,
    persistHistory = false,
  } = options;
  const historyStorageKey = `__ultrahistory__${key}`;

  const [value, setStoreValue] = useUltraStore<T>(key, initialValue, storage);
  const valueRef = useRef(value);
  valueRef.current = value;

  const [history, setHistory] = useState<HistoryState<T>>(() => {
    if (persistHistory) {
      const saved = storage.get<HistoryState<T>>(historyStorageKey);
      if (saved && Array.isArray(saved.past) && Array.isArray(saved.future)) {
        return saved;
      }
    }
    return { past: [], future: [] };
  });

  const historyRef = useRef(history);
  historyRef.current = history;

  const commitHistory = useCallback(
    (next: HistoryState<T>) => {
      historyRef.current = next;
      setHistory(next);
      if (persistHistory) {
        storage.set(historyStorageKey, next);
      }
    },
    [persistHistory, storage, historyStorageKey]
  );

  const setValue = useCallback(
    (newValue: T | ((prev: T) => T)) => {
      const current = valueRef.current;
      const resolvedValue =
        typeof newValue === 'function'
          ? (newValue as (prev: T) => T)(current)
          : newValue;

      if (Object.is(resolvedValue, current)) {
        return;
      }

      const nextPast = [...historyRef.current.past, current];
      const trimmedPast =
        nextPast.length > maxHistory
          ? nextPast.slice(nextPast.length - maxHistory)
          : nextPast;

      commitHistory({ past: trimmedPast, future: [] });
      setStoreValue(resolvedValue);
    },
    [maxHistory, commitHistory, setStoreValue]
  );

  const undo = useCallback(() => {
    const { past, future } = historyRef.current;
    if (past.length === 0) {
      return;
    }

    const previous = past[past.length - 1];
    const current = valueRef.current;

    commitHistory({
      past: past.slice(0, past.length - 1),
      future: [current, ...future],
    });
    setStoreValue(previous);
  }, [commitHistory, setStoreValue]);

  const redo = useCallback(() => {
    const { past, future } = historyRef.current;
    if (future.length === 0) {
      return;
    }

    const next = future[0];
    const current = valueRef.current;

    commitHistory({
      past: [...past, current],
      future: future.slice(1),
    });
    setStoreValue(next);
  }, [commitHistory, setStoreValue]);

  const clearHistory = useCallback(() => {
    commitHistory({ past: [], future: [] });
  }, [commitHistory]);

  return {
    value,
    setValue,
    undo,
    redo,
    clearHistory,
    past: history.past,
    future: history.future,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}
