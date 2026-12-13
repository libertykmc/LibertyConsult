import { createApp } from './app';
import { config } from './config';

async function main() {
  const app = await createApp();
  const cfg = config();
  await app.listen(cfg.port, cfg.host);
  console.log(`LibertyConsult API listening on ${cfg.host}:${cfg.port}`);
}
main().catch(() => {
  console.error('Startup failed: check configuration and PostgreSQL');
  process.exitCode = 1;
});
