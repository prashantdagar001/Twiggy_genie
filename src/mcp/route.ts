import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router } from 'express';
import { bearerToken } from '../http/app.ts';
import type { Services } from '../services.ts';
import { buildMcpServer } from './server.ts';

/** Streamable HTTP without sessions: every request carries its token and gets its own server bound to that user. */
export function mcpRoutes(services: Services): Router {
  const router = Router();
  router.post('/mcp', async (req, res) => {
    const token = bearerToken(req);
    const user = token ? await services.users.byToken(token, ['mcp', 'eval']) : undefined;
    if (!user) {
      res.status(401).set('WWW-Authenticate', 'Bearer realm="twiggy"').json({
        jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Send a valid Twiggy token: Authorization: Bearer <token>' },
      });
      return;
    }
    const server = buildMcpServer(services, user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  router.all('/mcp', (_req, res) => {
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST.' } });
  });
  return router;
}
