import { isBrowserRuntime } from '../runtime.js';
import { PostMessageTransport } from './postMessageTransport.js';
import type { MessageTransport } from './types.js';
import { WebSocketTransport } from './webSocketTransport.js';

function createTransport(): MessageTransport {
  if (!isBrowserRuntime) {
    return new PostMessageTransport();
  }
  if (import.meta.env.DEV) {
    return {
      send: () => {
        // Vite browser mock has no host process; outbound messages are intentionally ignored.
      },
      onMessage: (handler) => {
        const listener = (e: MessageEvent) => handler(e.data);
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
      },
      dispose: () => {
        // No resources to release.
      },
    };
  }
  // Standalone browser: connect via WebSocket to the same host serving the SPA
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;
  const ws = new WebSocketTransport(wsUrl);
  ws.connect();
  return ws;
}

/** Singleton transport instance. Import this everywhere instead of vscodeApi. */
export const transport: MessageTransport = createTransport();
export type { MessageTransport } from './types.js';
