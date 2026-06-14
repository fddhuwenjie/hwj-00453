const http = require('http');
const https = require('https');
const { URL } = require('url');

class Benchmark {
  constructor(proxyUrl = null) {
    this.proxyUrl = proxyUrl;
  }

  async run(options) {
    const {
      url,
      method = 'GET',
      concurrency = 10,
      total = 100,
      headers = {},
      body = null,
      timeout = 30000
    } = options;

    console.log('\n' + '='.repeat(80));
    console.log('  BENCHMARK TEST');
    console.log('='.repeat(80));
    console.log(`  URL:          ${url}`);
    console.log(`  Method:       ${method}`);
    console.log(`  Concurrency:  ${concurrency}`);
    console.log(`  Total:        ${total} requests`);
    console.log(`  Proxy:        ${this.proxyUrl || 'none'}`);
    console.log('='.repeat(80) + '\n');

    const results = [];
    const startTime = Date.now();
    let completed = 0;
    let active = 0;
    let index = 0;

    return new Promise((resolve) => {
      const runNext = () => {
        if (index >= total && active === 0) {
          const totalTime = Date.now() - startTime;
          const stats = this.calculateStats(results, totalTime);
          this.printResults(stats, url, method);
          resolve(stats);
          return;
        }

        while (active < concurrency && index < total) {
          active++;
          const reqIndex = index++;
          
          this.makeRequest(url, method, headers, body, timeout)
            .then((result) => {
              results.push(result);
              completed++;
              this.printProgress(completed, total);
            })
            .catch((err) => {
              results.push({ success: false, error: err.message, duration: timeout });
              completed++;
              this.printProgress(completed, total);
            })
            .finally(() => {
              active--;
              runNext();
            });
        }
      };

      runNext();
    });
  }

  makeRequest(url, method, headers, body, timeout) {
    return new Promise((resolve, reject) => {
      try {
        const parsedUrl = new URL(url);
        const isHttps = url.startsWith('https://');

        const reqHeaders = { ...headers };
        if (body && !reqHeaders['content-length']) {
          const bodyBuffer = typeof body === 'string' ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
          reqHeaders['content-length'] = String(bodyBuffer.length);
        }
        reqHeaders['connection'] = 'close';

        let requestOptions = {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (isHttps ? 443 : 80),
          path: parsedUrl.pathname + parsedUrl.search,
          method,
          headers: reqHeaders,
          rejectUnauthorized: false,
          timeout
        };

        if (this.proxyUrl) {
          const proxyParsed = new URL(this.proxyUrl);
          requestOptions = {
            hostname: proxyParsed.hostname,
            port: proxyParsed.port || 80,
            path: url,
            method,
            headers: reqHeaders,
            rejectUnauthorized: false,
            timeout
          };
        }

        const startTime = Date.now();
        const lib = isHttps && !this.proxyUrl ? https : http;

        const req = lib.request(requestOptions, (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const duration = Date.now() - startTime;
            const responseBody = Buffer.concat(chunks);
            resolve({
              success: true,
              statusCode: res.statusCode,
              duration,
              responseSize: responseBody.length,
              error: null
            });
          });
        });

        req.on('timeout', () => {
          req.destroy();
          reject(new Error('Request timeout'));
        });

        req.on('error', (err) => {
          reject(err);
        });

        if (body) {
          const bodyBuffer = typeof body === 'string' ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
          req.write(bodyBuffer);
        }
        req.end();

      } catch (err) {
        reject(err);
      }
    });
  }

  calculateStats(results, totalTime) {
    const successResults = results.filter(r => r.success && r.statusCode);
    const durations = successResults.map(r => r.duration).sort((a, b) => a - b);
    const errorCount = results.filter(r => !r.success || (r.statusCode && r.statusCode >= 500)).length;

    const percentile = (p) => {
      if (durations.length === 0) return 0;
      const idx = Math.ceil((p / 100) * durations.length) - 1;
      return durations[Math.max(0, Math.min(idx, durations.length - 1))];
    };

    const avg = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;

    return {
      totalRequests: results.length,
      successCount: successResults.length,
      errorCount,
      errorRate: (errorCount / results.length * 100).toFixed(2),
      totalTime,
      qps: (results.length / (totalTime / 1000)).toFixed(2),
      avgDuration: avg.toFixed(2),
      minDuration: durations.length > 0 ? durations[0] : 0,
      maxDuration: durations.length > 0 ? durations[durations.length - 1] : 0,
      p50: percentile(50),
      p95: percentile(95),
      p99: percentile(99),
      statusCodes: this.countStatusCodes(successResults),
      durations
    };
  }

  countStatusCodes(results) {
    const counts = {};
    for (const r of results) {
      const code = String(r.statusCode);
      counts[code] = (counts[code] || 0) + 1;
    }
    return counts;
  }

  printProgress(completed, total) {
    const percent = Math.floor((completed / total) * 100);
    const barLen = 40;
    const filled = Math.floor((completed / total) * barLen);
    const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled);
    process.stdout.write(`\r  Progress: [${bar}] ${completed}/${total} (${percent}%)`);
    if (completed === total) process.stdout.write('\n\n');
  }

  printResults(stats, url, method) {
    console.log('\n' + '='.repeat(80));
    console.log('  BENCHMARK RESULTS');
    console.log('='.repeat(80));

    console.log('\n  📊 SUMMARY');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${'Total Requests'.padEnd(25)} ${String(stats.totalRequests).padStart(15)}`);
    console.log(`  ${'Successful'.padEnd(25)} ${String(stats.successCount).padStart(15)}`);
    console.log(`  ${'Errors'.padEnd(25)} ${String(stats.errorCount).padStart(15)}`);
    console.log(`  ${'Error Rate'.padEnd(25)} ${(stats.errorRate + '%').padStart(15)}`);
    console.log(`  ${'Total Time'.padEnd(25)} ${(stats.totalTime + 'ms').padStart(15)}`);
    console.log(`  ${'QPS'.padEnd(25)} ${(stats.qps + ' req/s').padStart(15)}`);

    console.log('\n  ⏱️  RESPONSE TIME');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${'Average'.padEnd(15)} ${'Min'.padEnd(15)} ${'Max'.padEnd(15)} ${'P50'.padEnd(15)} ${'P95'.padEnd(15)} ${'P99'.padEnd(15)}`);
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${(stats.avgDuration + 'ms').padEnd(15)} ${(stats.minDuration + 'ms').padEnd(15)} ${(stats.maxDuration + 'ms').padEnd(15)} ${(stats.p50 + 'ms').padEnd(15)} ${(stats.p95 + 'ms').padEnd(15)} ${(stats.p99 + 'ms').padEnd(15)}`);

    console.log('\n  📈 STATUS CODE DISTRIBUTION');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    const maxCodeCount = Math.max(...Object.values(stats.statusCodes), 1);
    for (const [code, count] of Object.entries(stats.statusCodes).sort()) {
      const bar = '█'.repeat(Math.round((count / maxCodeCount) * 40));
      const percent = (count / stats.totalRequests * 100).toFixed(1);
      console.log(`  ${code.padEnd(10)} ${String(count).padStart(8)} (${percent.padStart(5)}%) ${bar}`);
    }

    console.log('\n  📊 LATENCY DISTRIBUTION (ms)');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    if (stats.durations.length > 0) {
      const maxLat = Math.max(...stats.durations);
      const buckets = [0, 50, 100, 200, 500, 1000, 2000, 5000, Infinity];
      const bucketLabels = ['<50', '50-100', '100-200', '200-500', '500-1000', '1-2s', '2-5s', '>5s'];
      const bucketCounts = new Array(buckets.length - 1).fill(0);

      for (const d of stats.durations) {
        for (let i = 0; i < buckets.length - 1; i++) {
          if (d >= buckets[i] && d < buckets[i + 1]) {
            bucketCounts[i]++;
            break;
          }
        }
      }

      const maxBucket = Math.max(...bucketCounts, 1);
      for (let i = 0; i < bucketCounts.length; i++) {
        const count = bucketCounts[i];
        if (count > 0) {
          const bar = '█'.repeat(Math.round((count / maxBucket) * 40));
          const percent = (count / stats.durations.length * 100).toFixed(1);
          console.log(`  ${bucketLabels[i].padEnd(10)} ${String(count).padStart(8)} (${percent.padStart(5)}%) ${bar}`);
        }
      }
    }

    console.log('\n' + '='.repeat(80) + '\n');
  }
}

module.exports = Benchmark;
