// Indirection so the dev-only mock (net/mock.ts) can replace fetch and WebSocket.
export interface Transport {
  fetch: typeof fetch;
  WebSocket: typeof WebSocket;
  mock: boolean;
}

export const transport: Transport = {
  fetch: (input, init) => fetch(input, init),
  WebSocket: globalThis.WebSocket,
  mock: false,
};
