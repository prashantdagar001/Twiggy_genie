import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectPglite } from '../src/db/db.ts';
import { setupDatabase } from '../src/db/setup.ts';
import { createApp } from '../src/http/app.ts';
import { createServices } from '../src/services.ts';

/** A real server on a free port with its own in-memory database. */
export async function startApp() {
  const db = await connectPglite();
  await setupDatabase(db);
  const services = createServices(db);
  const server = createApp(services).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;

  const evalToken = async (profile: object): Promise<string> => {
    const res = await fetch(`${url}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile) });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return ((await res.json()) as { token: string }).token;
  };
  /** Connects the official MCP client over HTTP, exactly as an external assistant would. */
  const connect = async (profile: object) => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...profile });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    await client.listTools(); // as real clients do; it also turns on output validation in the SDK
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const data = (result.structuredContent ?? JSON.parse((result.content as { text: string }[])[0]!.text)) as any;
      return { ok: !result.isError, data, code: data?.error?.code as string | undefined };
    };
    return { client, token, call };
  };
  const stop = async () => {
    server.close();
    server.closeAllConnections();
    await db.close();
  };
  return { url, services, db, evalToken, connect, stop };
}
