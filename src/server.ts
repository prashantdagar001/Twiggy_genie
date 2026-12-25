import { config } from './config.ts';
import { connectPglite, connectPostgres } from './db/db.ts';
import { setupDatabase } from './db/setup.ts';
import { createApp } from './http/app.ts';
import { createServices } from './services.ts';

if (config.production && !config.databaseUrl) throw new Error('Set DATABASE_URL in production.');
const db = config.databaseUrl ? connectPostgres(config.databaseUrl) : await connectPglite(config.pgliteDir);
await setupDatabase(db);
const services = createServices(db);
const stopSimulator = services.orders.startSimulator();
const server = createApp(services).listen(config.port, () => console.log(`Twiggy is listening on http://localhost:${config.port}`));

const shutdown = () => {
  stopSimulator();
  server.close(() => void db.close().then(() => process.exit(0)));
  server.closeAllConnections();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
