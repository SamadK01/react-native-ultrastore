/**
 * useUltraMutation (v4.0)
 * Optimistic mutations with automatic query invalidation & offline queue persistence
 */

import { useCallback, useRef, useState } from 'react';
import { defaultStorage, type StorageEngine } from '../storage';
import { invalidateQueries } from './queryClient';
import type { OfflineMutationQueue } from './offlineQueue';

export type MutationStatus =
  | 'idle'
  | 'pending'
  | 'success'
  | 'error'
  | 'queued';

export interface UltraMutationOfflineConfig {
  queue: OfflineMutationQueue;
  type: string;
  /** Return true if device is currently offline (immediately queues without calling mutationFn) */
  isOffline?: () => boolean;
  /** Decide whether a caught error should queue the mutation for retry. Default: network-like errors */
  shouldQueue?: (error: Error) => boolean;
  maxRetries?: number;
}

export interface UltraMutationOptions<TData, TVariables, TContext = unknown> {
  /** Runs before mutationFn; return rollback context for optimistic UI updates */
  onMutate?: (variables: TVariables) => TContext | Promise<TContext>;
  onSuccess?: (
    data: TData,
    variables: TVariables,
    context: TContext | undefined
  ) => void;
  onError?: (
    error: Error,
    variables: TVariables,
    context: TContext | undefined
  ) => void;
  onSettled?: (
    data: TData | undefined,
    error: Error | undefined,
    variables: TVariables,
    context: TContext | undefined
  ) => void;
  /** Query keys or prefixes to invalidate automatically upon success */
  invalidateKeys?: string[];
  /** Storage engine used for invalidation */
  storage?: StorageEngine;
  /** Persist failed/offline mutations in an OfflineMutationQueue */
  offlineQueue?: UltraMutationOfflineConfig;
}

export interface UltraMutationResult<TData, TVariables> {
  mutate: (variables: TVariables) => void;
  mutateAsync: (variables: TVariables) => Promise<TData | undefined>;
  data: TData | undefined;
  error: Error | undefined;
  status: MutationStatus;
  isIdle: boolean;
  isPending: boolean;
  isSuccess: boolean;
  isError: boolean;
  isQueued: boolean;
  reset: () => void;
}

const defaultShouldQueue = (error: Error): boolean => {
  const msg = error.message.toLowerCase();
  return (
    msg.includes('network') ||
    msg.includes('offline') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout')
  );
};

export function useUltraMutation<
  TData = unknown,
  TVariables = void,
  TContext = unknown,
>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options: UltraMutationOptions<TData, TVariables, TContext> = {}
): UltraMutationResult<TData, TVariables> {
  const [data, setData] = useState<TData | undefined>(undefined);
  const [error, setError] = useState<Error | undefined>(undefined);
  const [status, setStatus] = useState<MutationStatus>('idle');

  const mutationFnRef = useRef(mutationFn);
  mutationFnRef.current = mutationFn;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const reset = useCallback(() => {
    setData(undefined);
    setError(undefined);
    setStatus('idle');
  }, []);

  const mutateAsync = useCallback(
    async (variables: TVariables): Promise<TData | undefined> => {
      const opts = optionsRef.current;
      const storage: StorageEngine = opts.storage || defaultStorage;

      setStatus('pending');
      setError(undefined);

      let context: TContext | undefined;
      try {
        if (opts.onMutate) {
          context = await opts.onMutate(variables);
        }

        if (opts.offlineQueue?.isOffline?.()) {
          opts.offlineQueue.queue.enqueue(opts.offlineQueue.type, variables, {
            maxRetries: opts.offlineQueue.maxRetries,
          });
          setStatus('queued');
          return undefined;
        }

        const result = await mutationFnRef.current(variables);
        setData(result);
        setStatus('success');

        if (opts.invalidateKeys && opts.invalidateKeys.length > 0) {
          opts.invalidateKeys.forEach((key) => invalidateQueries(key, storage));
        }

        opts.onSuccess?.(result, variables, context);
        opts.onSettled?.(result, undefined, variables, context);
        return result;
      } catch (err) {
        const normalizedError =
          err instanceof Error ? err : new Error(String(err));

        if (opts.offlineQueue) {
          const shouldQueue =
            opts.offlineQueue.shouldQueue ?? defaultShouldQueue;
          if (shouldQueue(normalizedError)) {
            opts.offlineQueue.queue.enqueue(opts.offlineQueue.type, variables, {
              maxRetries: opts.offlineQueue.maxRetries,
            });
            setStatus('queued');
            return undefined;
          }
        }

        setError(normalizedError);
        setStatus('error');
        opts.onError?.(normalizedError, variables, context);
        opts.onSettled?.(undefined, normalizedError, variables, context);
        throw normalizedError;
      }
    },
    []
  );

  const mutate = useCallback(
    (variables: TVariables) => {
      mutateAsync(variables).catch(() => {
        // Error state and onError callback already handled inside mutateAsync
      });
    },
    [mutateAsync]
  );

  return {
    mutate,
    mutateAsync,
    data,
    error,
    status,
    isIdle: status === 'idle',
    isPending: status === 'pending',
    isSuccess: status === 'success',
    isError: status === 'error',
    isQueued: status === 'queued',
    reset,
  };
}
