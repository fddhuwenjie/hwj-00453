#!/usr/bin/env node

const path = require('path');
const ProxyServer = require('./src/proxy-server');
const ProxyDatabase = require('./src/database');
const StatsPresenter = require('./src/stats');

const args = process.argv.slice(2);
const command = args[0];

function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        options[key] = next;
        i++;
      } else {
        options[key] = true;
      }
    }
  }
  return options;
}

function printUsage() {
  console.log(`
Usage: node proxy.js <command> [options]

Commands:
  start    Start the proxy server
  query    Query proxy history records
  stats    Show proxy statistics

Start Options:
  --port <port>       Port to listen on (default: 8453)
  --rules <path>      Path to rules YAML file
  --mitm              Enable HTTPS MITM mode
  --data-dir <path>   Data directory (default: ./data)

Query Options:
  --domain <name>     Filter by domain
  --status <code>     Filter by status code
  --start <time>      Start timestamp (ms)
  --end <time>        End timestamp (ms)
  --limit <n>         Max records (default: 100)

Examples:
  node proxy.js start --port 8453 --rules rules.yaml
  node proxy.js start --mitm --rules rules.yaml
  node proxy.js query --domain example.com --status 200
  node proxy.js stats
`);
}

async function main() {
  if (!command) {
    printUsage();
    process.exit(1);
  }

  const options = parseArgs(args.slice(1));
  const dataDir = options['data-dir'] || path.join(process.cwd(), 'data');

  switch (command) {
    case 'start':
      await startServer(options, dataDir);
      break;
    case 'query':
      await queryRecords(options, dataDir);
      break;
    case 'stats':
      await showStats(dataDir);
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printUsage();
      process.exit(1);
  }
}

async function startServer(options, dataDir) {
  const port = parseInt(options.port) || 8453;
  const rulesPath = options.rules ? path.resolve(options.rules) : null;
  const mitm = !!options.mitm;

  const server = new ProxyServer({
    port,
    rulesPath,
    mitm,
    dataDir
  });

  try {
    await server.start();

    process.on('SIGINT', async () => {
      console.log('\n[Proxy] Shutting down...');
      await server.stop();
      console.log('[Proxy] Stopped gracefully');
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      console.log('\n[Proxy] Shutting down...');
      await server.stop();
      console.log('[Proxy] Stopped gracefully');
      process.exit(0);
    });

    await new Promise(() => {});

  } catch (err) {
    console.error(`Failed to start server: ${err.message}`);
    process.exit(1);
  }
}

async function queryRecords(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);

  const filters = {};
  if (options.domain) filters.domain = options.domain;
  if (options.status) filters.statusCode = parseInt(options.status);
  if (options.start) filters.startTime = parseInt(options.start);
  if (options.end) filters.endTime = parseInt(options.end);
  if (options.limit) filters.limit = parseInt(options.limit);

  const records = db.query(filters);

  console.log('\n' + '='.repeat(120));
  console.log(`  QUERY RESULTS (${records.length} records)`);
  console.log('='.repeat(120));
  console.log(`${'Time'.padEnd(20)} ${'Method'.padEnd(8)} ${'Status'.padEnd(8)} ${'Size'.padEnd(12)} ${'Duration'.padEnd(10)}  URL`);
  console.log('─'.repeat(120));

  for (const r of records) {
    const time = new Date(r.timestamp).toLocaleString();
    const url = r.url.length > 50 ? r.url.slice(0, 47) + '...' : r.url;
    const size = formatBytes(r.request_size + r.response_size);
    console.log(`${time.padEnd(20)} ${r.method.padEnd(8)} ${String(r.status_code || '-').padEnd(8)} ${size.padEnd(12)} ${formatDuration(r.duration).padEnd(10)}  ${url}`);
  }

  console.log('='.repeat(120) + '\n');

  db.close();
}

async function showStats(dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const presenter = new StatsPresenter(db);
  presenter.printStats();
  db.close();
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
