/**
 * useUltraStream Hook (v4.0)
 * Smooth, frame-throttled React hook for rendering high-frequency LLM token streams
 */

import { useEffect, useRef, useState } from 'react';
import { defaultStreamCache, type UltraStreamCache } from './streamCache';

export interface UseUltraStreamOptions {
  /** Custom UltraStreamCache instance. Default: defaultStreamCache */
  cache?: UltraStreamCache;
  /** Minimum interval in ms between UI re-renders while tokens arrive. Default: 50ms (20fps) */
  throttleMs?: number;
  /** Initial text before any tokens arrive */
  initialText?: string;
}

export interface UseUltraStreamResult {
  text: string;
  isStreaming: boolean;
}

/**
 * Subscribe to a live LLM token stream with built-in frame throttling so
 * high-frequency tokens never jank React Native animations or scrolling.
 */
export function useUltraStream(
  streamId: string,
  options: UseUltraStreamOptions = {}
): UseUltraStreamResult {
  const {
    cache = defaultStreamCache,
    throttleMs = 50,
    initialText = '',
  } = options;

  const [state, setState] = useState<UseUltraStreamResult>(() => {
    const existing = cache.getStream(streamId);
    return {
      text: existing || initialText,
      isStreaming: cache.isStreaming(streamId),
    };
  });

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEmitRef = useRef<number>(0);
  const latestRef = useRef<UseUltraStreamResult>(state);

  useEffect(() => {
    const existing = cache.getStream(streamId);
    const active = cache.isStreaming(streamId);
    const nextInit: UseUltraStreamResult = {
      text: existing || initialText,
      isStreaming: active,
    };
    latestRef.current = nextInit;
    setState(nextInit);

    const unsubscribe = cache.subscribe(streamId, (text, isStreaming) => {
      latestRef.current = { text, isStreaming };

      // Always flush immediately when the stream completes or throttleMs <= 0
      if (!isStreaming || throttleMs <= 0) {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        lastEmitRef.current = Date.now();
        setState({ text, isStreaming });
        return;
      }

      const elapsed = Date.now() - lastEmitRef.current;
      if (elapsed >= throttleMs) {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        lastEmitRef.current = Date.now();
        setState({ text, isStreaming });
      } else if (!timerRef.current) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          lastEmitRef.current = Date.now();
          setState(latestRef.current);
        }, throttleMs - elapsed);
      }
    });

    return () => {
      unsubscribe();
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [cache, streamId, throttleMs, initialText]);

  return state;
}
