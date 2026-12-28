/**
 * UltraStreamCache (v4.0)
 * Zero-overhead LLM token buffer with optional subscription support for throttled React hooks
 */

import { defaultStorage, StorageEngine } from '../storage';

interface StreamBuffer {
  chunks: string[];
  snapshot: string;
  dirty: boolean;
}

type StreamListener = (text: string, active: boolean) => void;

export class UltraStreamCache {
  private readonly storage: StorageEngine;
  private readonly activeStreams = new Map<string, StreamBuffer>();
  private readonly listeners = new Map<string, Set<StreamListener>>();

  constructor(storage: StorageEngine = defaultStorage) {
    this.storage = storage;
  }

  appendStreamToken(streamId: string, token: string): void {
    if (streamId.length === 0 || token.length === 0) {
      return;
    }

    let stream = this.activeStreams.get(streamId);
    if (!stream) {
      stream = { chunks: [], snapshot: '', dirty: false };
      this.activeStreams.set(streamId, stream);
    }

    stream.chunks.push(token);
    stream.dirty = true;
    this.notify(streamId, true);
  }

  getStream(streamId: string): string {
    const stream = this.activeStreams.get(streamId);
    if (!stream) {
      return '';
    }

    if (stream.dirty) {
      stream.snapshot = stream.chunks.join('');
      stream.dirty = false;
    }
    return stream.snapshot;
  }

  getStreamTokens(streamId: string): string[] {
    const stream = this.activeStreams.get(streamId);
    return stream ? stream.chunks.slice() : [];
  }

  isStreaming(streamId: string): boolean {
    return this.activeStreams.has(streamId);
  }

  getActiveStreamIds(): string[] {
    return Array.from(this.activeStreams.keys());
  }

  /**
   * Persist accumulated stream text to storage and clear the in-memory token buffer.
   */
  flushStream(streamId: string): string {
    const text = this.getStream(streamId);
    if (streamId.length === 0) {
      return text;
    }
    this.storage.set(streamId, text);
    this.activeStreams.delete(streamId);
    this.notify(streamId, false, text);
    return text;
  }

  /**
   * Discard an active stream buffer without persisting.
   */
  clearStream(streamId: string): void {
    this.activeStreams.delete(streamId);
    this.notify(streamId, false, '');
  }

  /**
   * Subscribe to stream updates (used internally by `useUltraStream`).
   * Zero work is performed on append if no listener is registered.
   */
  subscribe(streamId: string, listener: StreamListener): () => void {
    let set = this.listeners.get(streamId);
    if (!set) {
      set = new Set();
      this.listeners.set(streamId, set);
    }
    set.add(listener);

    return () => {
      const current = this.listeners.get(streamId);
      if (current) {
        current.delete(listener);
        if (current.size === 0) {
          this.listeners.delete(streamId);
        }
      }
    };
  }

  private notify(streamId: string, active: boolean, finalText?: string): void {
    const set = this.listeners.get(streamId);
    if (!set || set.size === 0) {
      return;
    }
    const text = finalText !== undefined ? finalText : this.getStream(streamId);
    set.forEach((listener) => {
      try {
        listener(text, active);
      } catch (err) {
        console.error('[UltraStore] Error in stream listener:', err);
      }
    });
  }
}

export const defaultStreamCache = new UltraStreamCache();
