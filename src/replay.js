const http = require('http');
const https = require('https');
const { URL } = require('url');

class RequestReplayer {
  constructor(db, proxyUrl = null) {
    this.db = db;
    this.proxyUrl = proxyUrl;
  }

  replayById(id, options = {}) {
    const record = this.db.getById(id);
    if (!record) {
      console.error(`Request with id ${id} not found`);
      return null;
    }
    return this.replayRequest(record, options);
  }

  replayByDomain(domain, options = {}) {
    const records = this.db.queryByDomain(domain, options.limit || 10);
    if (records.length === 0) {
      console.error(`No records found for domain ${domain}`);
      return [];
    }
    console.log(`\nReplaying ${records.length} requests for domain ${domain}...\n`);
    return records.map(r => this.replayRequest(r, options));
  }

  replayRequest(record, options = {}) {
    return new Promise((resolve) => {
      try {
        const parsedUrl = new URL(record.url);
        const isHttps = record.url.startsWith('https://');
        const method = record.method || 'GET';
        
        let headers = record.request_headers || {};
        if (options.headers) {
          for (const [key, value] of Object.entries(options.headers)) {
            headers[key.toLowerCase()] = value;
          }
        }
        delete headers['proxy-connection'];
        delete headers['connection'];
        headers['connection'] = 'close';
        
        let body = record.request_body || Buffer.alloc(0);
        if (options.body !== undefined && options.body !== null) {
          body = typeof options.body === 'string' ? Buffer.from(options.body) : Buffer.from(JSON.stringify(options.body));
          headers['content-length'] = String(body.length);
        }

        let requestOptions = {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (isHttps ? 443 : 80),
          path: parsedUrl.pathname + parsedUrl.search,
          method,
          headers,
          rejectUnauthorized: false
        };

        if (this.proxyUrl) {
          const proxyParsed = new URL(this.proxyUrl);
          requestOptions = {
            hostname: proxyParsed.hostname,
            port: proxyParsed.port || 80,
            path: record.url,
            method,
            headers,
            rejectUnauthorized: false
          };
        }

        const startTime = Date.now();
        const lib = isHttps && !this.proxyUrl ? https : http;
        
        console.log(`[Replay] ${method} ${record.url}`);
        
        const req = lib.request(requestOptions, (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const duration = Date.now() - startTime;
            const responseBody = Buffer.concat(chunks);
            console.log(`  ↳ ${res.statusCode} | ${responseBody.length} bytes | ${duration}ms`);
            resolve({
              success: true,
              statusCode: res.statusCode,
              duration,
              responseSize: responseBody.length,
              responseBody: responseBody.length < 1024 * 1024 ? responseBody : null,
              responseHeaders: res.headers
            });
          });
        });

        req.on('error', (err) => {
          const duration = Date.now() - startTime;
          console.log(`  ↳ ERROR: ${err.message} | ${duration}ms`);
          resolve({
            success: false,
            error: err.message,
            duration
          });
        });

        if (body && body.length > 0) {
          req.write(body);
        }
        req.end();

      } catch (err) {
        console.log(`  ↳ ERROR: ${err.message}`);
        resolve({
          success: false,
          error: err.message,
          duration: 0
        });
      }
    });
  }
}

module.exports = RequestReplayer;
