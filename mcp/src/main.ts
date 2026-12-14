/** Einstieg: Konfiguration lesen, Server über stdio anbieten. Meldungen gehen an stderr. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ConfigError, loadConfig } from './config';
import { createFetch } from './fetch';
import { createServer } from './server';
import { RealmSource } from './source';

const warn = (msg: string) => process.stderr.write(`reich-mcp: ${msg}\n`);

try {
  const config = loadConfig(process.env, warn);
  const server = createServer(new RealmSource(config, createFetch(config.clientCert)), {
    allowDelete: config.allowDelete,
  });
  await server.connect(new StdioServerTransport());
  warn(`bereit, ${config.realms.length} Reich(e) aus ${config.source}`);
} catch (err) {
  warn(err instanceof ConfigError ? err.message : String(err));
  process.exit(1);
}
