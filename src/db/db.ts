import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  query: Query;
  /** Runs fn in a transaction: rolls back if it throws. */
  tx<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export function connectPostgres(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // Without a listener on the client itself, losing a connection during a transaction would stop the whole server.
  pool.on('connect', (client) => void client.on('error', (error) => console.error('Postgres connection lost:', error.message)));
  pool.on('error', () => {}); // the same loss while idle, already logged above
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[],
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(async <T>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[]);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
  };
}

/** Embedded Postgres for development and tests. Omit dir for an in-memory database. */
export async function connectPglite(dir?: string): Promise<Db> {
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir);
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows,
    tx: (fn) =>
      lite.transaction((t) => fn(async <T>(sql: string, params: unknown[] = []) => (await t.query<T>(sql, params)).rows)) as Promise<never>,
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
  };
}
