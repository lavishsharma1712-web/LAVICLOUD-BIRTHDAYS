type Handler = (event: string, data: any) => void;

const handlers = new Set<Handler>();

/** Subscribe to server-sent events relayed by the App shell. */
export function onSse(handler: Handler) {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export function emitSse(event: string, data: any) {
  for (const handler of handlers) {
    try {
      handler(event, data);
    } catch {
      /* a broken listener must not stop the others */
    }
  }
}
