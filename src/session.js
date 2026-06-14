const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');

class SessionManager {
  constructor(db, proxyUrl = null) {
    this.db = db;
    this.proxyUrl = proxyUrl;
  }

  saveSession(options) {
    const {
      startTime,
      endTime,
      domain,
      output = 'session.json',
      limit = 1000
    } = options;

    console.log('\n' + '='.repeat(80));
    console.log('  SAVE SESSION');
    console.log('='.repeat(80));

    const filters = {};
    if (startTime) filters.startTime = startTime;
    if (endTime) filters.endTime = endTime;
    if (domain) filters.domain = domain;
    filters.limit = limit;

    const records = this.db.query(filters);
    if (records.length === 0) {
      console.error('No records found for the given filters');
      return null;
    }

    const session = this.buildSession(records);
    const outputPath = path.resolve(output);
    fs.writeFileSync(outputPath, JSON.stringify(session, null, 2));

    console.log(`  Found ${records.length} requests`);
    console.log(`  Time range: ${new Date(session.startTime).toLocaleString()} → ${new Date(session.endTime).toLocaleString()}`);
    console.log(`  Duration: ${this.formatDuration(session.duration)}`);
    console.log(`  Saved to: ${outputPath}`);
    console.log('='.repeat(80) + '\n');

    return session;
  }

  buildSession(records) {
    const sorted = records.sort((a, b) => a.timestamp - b.timestamp);
    const startTime = sorted[0].timestamp;
    const endTime = sorted[sorted.length - 1].timestamp;

    const requests = sorted.map((r, idx) => {
      const prevTime = idx === 0 ? startTime : sorted[idx - 1].timestamp;
      const delay = r.timestamp - prevTime;

      return {
        id: r.id,
        delay,
        absoluteTime: r.timestamp,
        method: r.method,
        url: r.url,
        headers: r.request_headers || {},
        body: r.request_body ? (Buffer.isBuffer(r.request_body) ? r.request_body.toString('base64') : r.request_body) : null,
        bodyEncoding: r.request_body ? 'base64' : null
      };
    });

    return {
      version: '1.0',
      createdAt: Date.now(),
      startTime,
      endTime,
      duration: endTime - startTime,
      requestCount: requests.length,
      requests
    };
  }

  async playSession(sessionPath, options = {}) {
    const {
      speed = 1.0,
      loop = 1,
      ignoreDelays = false
    } = options;

    const resolvedPath = path.resolve(sessionPath);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`Session file not found: ${resolvedPath}`);
      return null;
    }

    const session = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));

    console.log('\n' + '='.repeat(80));
    console.log('  PLAY SESSION');
    console.log('='.repeat(80));
    console.log(`  Session: ${sessionPath}`);
    console.log(`  Requests: ${session.requestCount}`);
    console.log(`  Speed: ${speed}x${ignoreDelays ? ' (no delays)' : ''}`);
    console.log(`  Loops: ${loop}`);
    console.log(`  Proxy: ${this.proxyUrl || 'none'}`);
    console.log('='.repeat(80) + '\n');

    const results = [];

    for (let loopIdx = 0; loopIdx < loop; loopIdx++) {
      if (loop > 1) {
        console.log(`\n  === Loop ${loopIdx + 1}/${loop} ===\n`);
      }

      for (let i = 0; i < session.requests.length; i++) {
        const req = session.requests[i];
        
        if (!ignoreDelays && req.delay > 0) {
          const actualDelay = Math.round(req.delay / speed);
          await this.sleep(actualDelay);
        }

        const result = await this.sendSessionRequest(req, i + 1, session.requestCount);
        results.push(result);
      }
    }

    this.printSessionResults(results);
    return results;
  }

  sendSessionRequest(req, idx, total) {
    return new Promise((resolve) => {
      try {
        const parsedUrl = new URL(req.url);
        const isHttps = req.url.startsWith('https://');
        const method = req.method || 'GET';

        let headers = { ...req.headers };
        delete headers['proxy-connection'];
        delete headers['connection'];
        headers['connection'] = 'close';

        let body = null;
        if (req.body) {
          body = Buffer.from(req.body, req.bodyEncoding || 'base64');
          headers['content-length'] = String(body.length);
        }

        let requestOptions = {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (isHttps ? 443 : 80),
          path: parsedUrl.pathname + parsedUrl.search,
          method,
          headers,
          rejectUnauthorized: false,
          timeout: 30000
        };

        if (this.proxyUrl) {
          const proxyParsed = new URL(this.proxyUrl);
          requestOptions = {
            hostname: proxyParsed.hostname,
            port: proxyParsed.port || 80,
            path: req.url,
            method,
            headers,
            rejectUnauthorized: false,
            timeout: 30000
          };
        }

        const startTime = Date.now();
        const lib = isHttps && !this.proxyUrl ? https : http;

        console.log(`  [${idx}/${total}] ${method} ${req.url}`);

        const httpReq = lib.request(requestOptions, (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const duration = Date.now() - startTime;
            const responseBody = Buffer.concat(chunks);
            console.log(`    ↳ ${res.statusCode} | ${responseBody.length} bytes | ${duration}ms`);
            resolve({
              success: true,
              statusCode: res.statusCode,
              duration,
              responseSize: responseBody.length
            });
          });
        });

        httpReq.on('error', (err) => {
          const duration = Date.now() - startTime;
          console.log(`    ↳ ERROR: ${err.message} | ${duration}ms`);
          resolve({
            success: false,
            error: err.message,
            duration
          });
        });

        if (body) {
          httpReq.write(body);
        }
        httpReq.end();

      } catch (err) {
        console.log(`    ↳ ERROR: ${err.message}`);
        resolve({
          success: false,
          error: err.message,
          duration: 0
        });
      }
    });
  }

  printSessionResults(results) {
    const successCount = results.filter(r => r.success).length;
    const errorCount = results.filter(r => !r.success).length;
    const durations = results.filter(r => r.success).map(r => r.duration);
    const avgDuration = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;

    console.log('\n' + '='.repeat(80));
    console.log('  SESSION RESULTS');
    console.log('='.repeat(80));
    console.log(`  Total Requests: ${results.length}`);
    console.log(`  Successful:     ${successCount}`);
    console.log(`  Errors:         ${errorCount}`);
    console.log(`  Success Rate:   ${((successCount / results.length) * 100).toFixed(1)}%`);
    console.log(`  Avg Duration:   ${avgDuration.toFixed(0)}ms`);
    console.log('='.repeat(80) + '\n');
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  formatDuration(ms) {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    const mins = Math.floor(ms / 60000);
    const secs = ((ms % 60000) / 1000).toFixed(0);
    return `${mins}m ${secs}s`;
  }
}

module.exports = SessionManager;
