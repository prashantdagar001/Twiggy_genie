import type { Response } from 'express';

/** Opens a server-sent event stream and keeps proxies from closing it. */
export function eventStream(res: Response, onClose: () => void) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.write(': connected\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
  res.on('close', () => {
    clearInterval(heartbeat);
    onClose();
  });
  return (data: object) => res.write(`data: ${JSON.stringify(data)}\n\n`);
}
