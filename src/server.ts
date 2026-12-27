import { createLlm } from './agent/llm.ts';
import { chatRoutes } from './agent/routes.ts';
import { config } from './config.ts';
import { connectPglite, connectPostgres } from './db/db.ts';
import { setupDatabase } from './db/setup.ts';
import { createGoogleSignIn } from './domain/google.ts';
import { createApp } from './http/app.ts';
import { createServices } from './services.ts';

if (config.production && !config.databaseUrl) throw new Error('Set DATABASE_URL in production.');
const db = config.databaseUrl ? connectPostgres(config.databaseUrl) : await connectPglite(config.pgliteDir);
await setupDatabase(db);
const services = createServices(db);
const stopSimulator = services.orders.startSimulator();
const llm = createLlm();
if (!llm) console.warn('Genie is off: set LLM_API_KEY and LLM_MODEL. The API and MCP server work without them.');
const server = createApp(services, chatRoutes(services, llm), config.googleClientId ? createGoogleSignIn(config.googleClientId) : undefined).listen(config.port, () => console.log(`Twiggy is listening on http://localhost:${config.port}`));

// Render's proxy reuses idle connections. Node closes them after 5 seconds by default, which shows up as random 502 errors.
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;

const shutdown = () => {
  stopSimulator();
  server.close(() => void db.close().then(() => process.exit(0)));
  server.closeAllConnections();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
