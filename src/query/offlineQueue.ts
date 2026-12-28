/**
 * OfflineMutationQueue (v4.0)
 * Durable FIFO mutation queue persisted to UltraStore (survives app restarts/kills)
 */

import { defaultStorage, type StorageEngine } from '../storage';

export interface QueuedMutation<P = any> {
  id: string;
  type: string;
  payload: P;
  createdAt: number;
  attempts: number;
  maxRetries: number;
  lastError?: string;
}

export type MutationQueueHandler<P = any> = (
  payload: P,
  item: QueuedMutation<P>
) => Promise<void>;

export interface FlushResult {
  processed: number;
  succeeded: number;
  failed: number;
  remaining: number;
}

export interface OfflineQueueOptions {
  /** Storage key for the persisted queue. Default: '__ultra_offline_queue__' */
  storageKey?: string;
  /** Default max retry attempts per mutation. Default: 3 */
  defaultMaxRetries?: number;
  /** Called whenever a mutation permanently fails after exhausting retries */
  onDeadLetter?: (item: QueuedMutation, error: Error) => void;
}

let queueIdCounter = 0;

export class OfflineMutationQueue {
  private readonly storage: StorageEngine;
  private readonly storageKey: string;
  private readonly defaultMaxRetries: number;
  private readonly onDeadLetter?: (item: QueuedMutation, error: Error) => void;
  private readonly handlers = new Map<string, MutationQueueHandler<any>>();
  private readonly listeners = new Set<(items: QueuedMutation[]) => void>();
  private flushingPromise: Promise<FlushResult> | null = null;

  constructor(
    storage: StorageEngine = defaultStorage,
    options: OfflineQueueOptions = {}
  ) {
    this.storage = storage;
    this.storageKey = options.storageKey || '__ultra_offline_queue__';
    this.defaultMaxRetries = options.defaultMaxRetries ?? 3;
    this.onDeadLetter = options.onDeadLetter;
  }

  /**
   * Register an async replay handler for a mutation type. Returns an unregister function.
   */
  registerHandler<P = any>(
    type: string,
    handler: MutationQueueHandler<P>
  ): () => void {
    this.handlers.set(type, handler);
    return () => {
      if (this.handlers.get(type) === handler) {
        this.handlers.delete(type);
      }
    };
  }

  /**
   * Persist a mutation to the FIFO offline queue.
   */
  enqueue<P = any>(
    type: string,
    payload: P,
    options: { id?: string; maxRetries?: number } = {}
  ): QueuedMutation<P> {
    const item: QueuedMutation<P> = {
      id:
        options.id ||
        `mut_${Date.now()}_${++queueIdCounter}_${Math.random().toString(36).slice(2, 7)}`,
      type,
      payload,
      createdAt: Date.now(),
      attempts: 0,
      maxRetries: options.maxRetries ?? this.defaultMaxRetries,
    };

    const queue = this.readQueue();
    queue.push(item);
    this.writeQueue(queue);
    return item;
  }

  /**
   * Return all pending queued mutations.
   */
  getPending(): QueuedMutation[] {
    return this.readQueue().slice();
  }

  /**
   * Number of pending mutations in the queue.
   */
  size(): number {
    return this.readQueue().length;
  }

  /**
   * Remove a specific queued mutation by ID.
   */
  remove(id: string): boolean {
    const queue = this.readQueue();
    const next = queue.filter((item) => item.id !== id);
    if (next.length === queue.length) {
      return false;
    }
    this.writeQueue(next);
    return true;
  }

  /**
   * Clear all pending mutations.
   */
  clear(): void {
    this.writeQueue([]);
  }

  /**
   * Subscribe to queue changes.
   */
  subscribe(listener: (items: QueuedMutation[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Replay pending mutations in FIFO order. Deduplicates concurrent flush calls.
   */
  async flush(): Promise<FlushResult> {
    if (this.flushingPromise) {
      return this.flushingPromise;
    }

    this.flushingPromise = this.runFlush().finally(() => {
      this.flushingPromise = null;
    });
    return this.flushingPromise;
  }

  private async runFlush(): Promise<FlushResult> {
    let processed = 0;
    let succeeded = 0;
    let failed = 0;

    const snapshot = this.readQueue();
    for (let i = 0; i < snapshot.length; i += 1) {
      const target = snapshot[i];
      const handler = this.handlers.get(target.type);
      if (!handler) {
        continue;
      }

      processed += 1;
      try {
        await handler(target.payload, target);
        this.remove(target.id);
        succeeded += 1;
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        failed += 1;
        const current = this.readQueue();
        const idx = current.findIndex((item) => item.id === target.id);
        if (idx !== -1) {
          const updated: QueuedMutation = {
            ...current[idx],
            attempts: current[idx].attempts + 1,
            lastError: error.message,
          };
          if (updated.attempts >= updated.maxRetries) {
            current.splice(idx, 1);
            this.writeQueue(current);
            this.onDeadLetter?.(updated, error);
          } else {
            current[idx] = updated;
            this.writeQueue(current);
          }
        }
      }
    }

    return {
      processed,
      succeeded,
      failed,
      remaining: this.readQueue().length,
    };
  }

  private readQueue(): QueuedMutation[] {
    const raw = this.storage.get<unknown>(this.storageKey);
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.filter(
      (item): item is QueuedMutation =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as QueuedMutation).id === 'string' &&
        typeof (item as QueuedMutation).type === 'string'
    );
  }

  private writeQueue(items: QueuedMutation[]): void {
    this.storage.set(this.storageKey, items);
    const copy = items.slice();
    this.listeners.forEach((listener) => {
      try {
        listener(copy);
      } catch (err) {
        console.error('[UltraStore] Error in offline queue listener:', err);
      }
    });
  }
}
