#!/usr/bin/env node

const path = require('path');
const ProxyServer = require('./src/proxy-server');
const ProxyDatabase = require('./src/database');
const StatsPresenter = require('./src/stats');
const RequestReplayer = require('./src/replay');
const Benchmark = require('./src/bench');
const RequestDiff = require('./src/diff');
const SessionManager = require('./src/session');
const AssertionManager = require('./src/assertions');
const HarExporter = require('./src/har-exporter');
const DashboardServer = require('./src/dashboard');

const args = process.argv.slice(2);
const command = args[0];

function parseArgs(args) {
  const options = {};
  const headers = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (key === 'header' && next && !next.startsWith('--')) {
        headers.push(next);
        i++;
      } else if (next && !next.startsWith('--')) {
        options[key] = next;
        i++;
      } else {
        options[key] = true;
      }
    }
  }
  if (headers.length > 0) {
    options.headers = {};
    for (const h of headers) {
      const colonIdx = h.indexOf(':');
      if (colonIdx !== -1) {
        const name = h.slice(0, colonIdx).trim();
        const value = h.slice(colonIdx + 1).trim();
        options.headers[name] = value;
      }
    }
  }
  return options;
}

function printUsage() {
  console.log(`
Usage: node proxy.js <command> [options]

Core Commands:
  start              Start the proxy server
  query              Query proxy history records
  stats              Show proxy statistics

Request Replay & Load Testing:
  replay             Replay requests from SQLite records
  bench              Run benchmark stress test

Traffic Diff & Regression Testing:
  diff               Compare two historical requests
  session            Save request sequence as session file
  play-session       Replay requests from a session file
  assert             Manage assertion rules
  violations         Show assertion violations

HAR Export & Web Dashboard:
  export-har         Export traffic to HAR 1.2 format
  dashboard          Start web dashboard on port 9453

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

Replay Options:
  --id <id>           Replay specific request by ID
  --domain <name>     Replay requests matching domain
  --limit <n>         Max requests to replay (default: 10)
  --header "K: V"     Add/override request header
  --body <data>       Override request body

Bench Options:
  --url <url>         Target URL to test
  --method <method>   HTTP method (default: GET)
  --concurrency <n>   Concurrent requests (default: 10)
  --total <n>         Total requests (default: 100)
  --body <data>       Request body
  --header "K: V"     Request header
  --proxy <url>       Proxy URL (e.g., http://localhost:8453)

Diff Options:
  --id1 <id>          First request ID
  --id2 <id>          Second request ID
  --url <url>         Compare two most recent requests for URL

Session Options:
  --start <time>      Start timestamp (ms)
  --end <time>        End timestamp (ms)
  --domain <name>     Filter by domain
  --output <file>     Output file (default: session.json)
  --limit <n>         Max requests (default: 1000)

Play-Session Options:
  --file <path>       Session file to play
  --speed <factor>    Playback speed (default: 1.0)
  --loop <n>          Number of loops (default: 1)
  --ignore-delays     Ignore original timing delays
  --proxy <url>       Proxy URL

Assert Options:
  add                 Add new assertion
    --pattern <p>     URL pattern to match
    --status <code>   Expected status code
    --body-contains <s> Body must contain string
    --max-duration <ms> Max response time
  list                List all assertions
  delete --id <id>    Delete assertion
  violations          Show assertion violations

Export-Har Options:
  --output <file>     Output file (default: proxy-traffic.har)
  --domain <name>     Filter by domain
  --start <time>      Start timestamp (ms)
  --end <time>        End timestamp (ms)
  --limit <n>         Max records (default: 1000)

Dashboard Options:
  --rules <path>      Path to rules YAML file
  --data-dir <path>   Data directory (default: ./data)

Examples:
  node proxy.js start --port 8453 --rules rules.yaml
  node proxy.js start --mitm --rules rules.yaml
  
  node proxy.js query --domain example.com --status 200
  node proxy.js stats
  
  node proxy.js replay --id 123 --header "X-Test: 1" --body '{"new":true}'
  node proxy.js replay --domain example.com --limit 5
  
  node proxy.js bench --url http://example.com --concurrency 10 --total 100
  node proxy.js bench --url http://example.com --proxy http://localhost:8453
  
  node proxy.js diff --id1 100 --id2 101
  node proxy.js diff --url http://example.com/api/test
  
  node proxy.js session --start 1700000000000 --end 1700010000000 --output mysession.json
  node proxy.js play-session --file mysession.json --speed 2.0
  
  node proxy.js assert add --pattern "*/api/test" --status 200 --max-duration 500
  node proxy.js assert list
  node proxy.js assert delete --id 1
  node proxy.js assert violations
  
  node proxy.js export-har --domain example.com --output example.har
  node proxy.js dashboard --rules rules.yaml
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
    case 'replay':
      await replayRequests(options, dataDir);
      break;
    case 'bench':
      await runBenchmark(options);
      break;
    case 'diff':
      await diffRequests(options, dataDir);
      break;
    case 'session':
      await saveSession(options, dataDir);
      break;
    case 'play-session':
      await playSession(options, dataDir);
      break;
    case 'assert':
      await handleAssert(options, dataDir);
      break;
    case 'export-har':
      await exportHar(options, dataDir);
      break;
    case 'dashboard':
      await startDashboard(options, dataDir);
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
  console.log(`${'ID'.padEnd(6)} ${'Time'.padEnd(20)} ${'Method'.padEnd(8)} ${'Status'.padEnd(8)} ${'Size'.padEnd(12)} ${'Duration'.padEnd(10)}  URL`);
  console.log('─'.repeat(120));

  for (const r of records) {
    const time = new Date(r.timestamp).toLocaleString();
    const url = r.url.length > 45 ? r.url.slice(0, 42) + '...' : r.url;
    const size = formatBytes(r.request_size + r.response_size);
    console.log(`${String(r.id).padEnd(6)} ${time.padEnd(20)} ${r.method.padEnd(8)} ${String(r.status_code || '-').padEnd(8)} ${size.padEnd(12)} ${formatDuration(r.duration).padEnd(10)}  ${url}`);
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

async function replayRequests(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const proxyUrl = options.proxy || null;
  const replayer = new RequestReplayer(db, proxyUrl);

  const replayOptions = {};
  if (options.headers) replayOptions.headers = options.headers;
  if (options.body !== undefined) replayOptions.body = options.body;

  let results;
  if (options.id) {
    const result = await replayer.replayById(parseInt(options.id), replayOptions);
    results = result ? [result] : [];
  } else if (options.domain) {
    replayOptions.limit = parseInt(options.limit) || 10;
    const promises = replayer.replayByDomain(options.domain, replayOptions);
    results = await Promise.all(promises);
  } else {
    console.error('Please specify --id or --domain');
    db.close();
    process.exit(1);
  }

  if (results && results.length > 0) {
    const success = results.filter(r => r && r.success).length;
    const errors = results.filter(r => r && !r.success).length;
    console.log(`\n  Replay complete: ${success} successful, ${errors} errors\n`);
  }

  db.close();
}

async function runBenchmark(options) {
  const proxyUrl = options.proxy || null;
  const bench = new Benchmark(proxyUrl);

  if (!options.url) {
    console.error('Please specify --url');
    process.exit(1);
  }

  const benchOptions = {
    url: options.url,
    method: options.method || 'GET',
    concurrency: parseInt(options.concurrency) || 10,
    total: parseInt(options.total) || 100,
    headers: options.headers || {},
    body: options.body || null
  };

  await bench.run(benchOptions);
}

async function diffRequests(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const diff = new RequestDiff(db);

  if (options.id1 && options.id2) {
    diff.diffById(parseInt(options.id1), parseInt(options.id2));
  } else if (options.url) {
    diff.diffByUrl(options.url);
  } else {
    console.error('Please specify --id1 and --id2, or --url');
    db.close();
    process.exit(1);
  }

  db.close();
}

async function saveSession(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const manager = new SessionManager(db);

  const sessionOptions = {
    startTime: options.start ? parseInt(options.start) : null,
    endTime: options.end ? parseInt(options.end) : null,
    domain: options.domain,
    output: options.output || 'session.json',
    limit: parseInt(options.limit) || 1000
  };

  manager.saveSession(sessionOptions);
  db.close();
}

async function playSession(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const proxyUrl = options.proxy || null;
  const manager = new SessionManager(db, proxyUrl);

  if (!options.file) {
    console.error('Please specify --file');
    db.close();
    process.exit(1);
  }

  const playOptions = {
    speed: parseFloat(options.speed) || 1.0,
    loop: parseInt(options.loop) || 1,
    ignoreDelays: !!options['ignore-delays']
  };

  await manager.playSession(options.file, playOptions);
  db.close();
}

async function handleAssert(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const manager = new AssertionManager(db);

  const subCommand = args[1];
  
  switch (subCommand) {
    case 'add':
      if (!options.pattern) {
        console.error('Please specify --pattern');
        process.exit(1);
      }
      manager.addAssertion(options);
      break;
    case 'list':
      manager.listAssertions();
      break;
    case 'delete':
      if (!options.id) {
        console.error('Please specify --id');
        process.exit(1);
      }
      manager.deleteAssertion(parseInt(options.id));
      break;
    case 'violations':
      manager.listViolations(parseInt(options.limit) || 50);
      break;
    default:
      console.log('Usage: node proxy.js assert <add|list|delete|violations> [options]');
  }

  db.close();
}

async function exportHar(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const exporter = new HarExporter(db);

  const exportOptions = {
    output: options.output || 'proxy-traffic.har',
    domain: options.domain,
    startTime: options.start ? parseInt(options.start) : null,
    endTime: options.end ? parseInt(options.end) : null,
    limit: parseInt(options.limit) || 1000
  };

  exporter.export(exportOptions);
  db.close();
}

async function startDashboard(options, dataDir) {
  const db = new ProxyDatabase(`${dataDir}/proxy.db`);
  const rulesPath = options.rules ? path.resolve(options.rules) : null;
  const dashboard = new DashboardServer(db, rulesPath);

  try {
    await dashboard.start();

    process.on('SIGINT', () => {
      console.log('\n[Dashboard] Shutting down...');
      dashboard.stop();
      db.close();
      console.log('[Dashboard] Stopped gracefully');
      process.exit(0);
    });

    process.on('SIGTERM', () => {
      console.log('\n[Dashboard] Shutting down...');
      dashboard.stop();
      db.close();
      console.log('[Dashboard] Stopped gracefully');
      process.exit(0);
    });

    await new Promise(() => {});

  } catch (err) {
    console.error(`Failed to start dashboard: ${err.message}`);
    db.close();
    process.exit(1);
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatDuration(ms) {
  if (!ms) return '0ms';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
