import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectPglite, connectPostgres } from '../src/db/db.ts';
import { setupDatabase } from '../src/db/setup.ts';
import type { GoogleSignIn } from '../src/domain/google.ts';
import { createApp } from '../src/http/app.ts';
import { createServices } from '../src/services.ts';

/** In memory by default. With TEST_DATABASE_URL, a new database on that Postgres server, as in production. */
export async function testDatabase() {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) return connectPglite();
  const name = `twiggy_test_${randomBytes(6).toString('hex')}`;
  const admin = connectPostgres(base);
  await admin.exec(`CREATE DATABASE ${name}`);
  await admin.close();
  return connectPostgres(new URL(`/${name}`, base).href);
}

/** A real server on a free port with its own database. */
export async function startApp(google?: GoogleSignIn) {
  const db = await testDatabase();
  await setupDatabase(db);
  const services = createServices(db);
  const server = createApp(services, undefined, google).listen(0);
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
