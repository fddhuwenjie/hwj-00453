const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const { URL } = require('url');
const { PassThrough } = require('stream');
const zlib = require('zlib');

const ProxyDatabase = require('./database');
const RuleEngine = require('./rules');
const CertificateManager = require('./cert-manager');
const RateLimiter = require('./rate-limiter');

class ProxyServer {
  constructor(options = {}) {
    this.port = options.port || 8453;
    this.mitm = options.mitm || false;
    this.rulesPath = options.rulesPath;
    this.dataDir = options.dataDir || './data';

    this.db = new ProxyDatabase(`${this.dataDir}/proxy.db`);
    this.rules = this.rulesPath ? new RuleEngine(this.rulesPath) : null;
    this.certManager = this.mitm ? new CertificateManager(`${this.dataDir}/certs`) : null;

    const initialRateLimit = options.rateLimit || (this.rules ? this.rules.rateLimit : {}) || {};
    this.rateLimiter = new RateLimiter(initialRateLimit);

    if (this.rules) {
      this.rules.onChange((rules, rateLimit) => {
        if (rateLimit && rateLimit.domains) {
          this.rateLimiter.loadConfig(rateLimit);
          console.log(`[Proxy] Rate limit config reloaded: ${Object.keys(rateLimit.domains).length} domains`);
        }
      });
    }

    this.server = http.createServer();
    this.mitmServers = new Map();

    this.server.on('request', (req, res) => this.handleHttpRequest(req, res));
    this.server.on('connect', (req, socket, head) => this.handleConnect(req, socket, head));
    this.server.on('error', (err) => this.onError(err));
  }

  async handleHttpRequest(req, res, isMitm = false, targetHost = null) {
    const startTime = Date.now();
    const requestId = Math.random().toString(36).slice(2, 10);

    let url = req.url;
    let method = req.method;

    if (isMitm && targetHost) {
      url = `https://${targetHost}${req.url}`;
    }

    const fullUrl = url;
    const domain = this.extractDomain(fullUrl);
    const isHttps = url.startsWith('https://');

    const requestChunks = [];
    for await (const chunk of req) {
      requestChunks.push(chunk);
    }
    const requestBody = Buffer.concat(requestChunks);
    const requestSize = requestBody.length;

    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    headers['connection'] = 'close';

    let logData = {
      timestamp: startTime,
      method,
      url: fullUrl,
      requestSize,
      requestHeaders: headers,
      requestBody: requestSize < 1024 * 1024 ? requestBody : null,
      isHttps,
      isMitm: isMitm ? 1 : 0
    };

    const matchingRule = this.rules ? this.rules.match(fullUrl, method) : null;

    if (matchingRule) {
      const action = matchingRule.action || matchingRule.type;
      console.log(`[${requestId}] Rule matched: [${action}] ${matchingRule.name || 'unnamed'} -> ${fullUrl}`);
    } else if (this.rules) {
      console.log(`[${requestId}] No rule matched, forwarding: ${method} ${fullUrl}`);
    } else {
      console.log(`[${requestId}] No rules configured, forwarding: ${method} ${fullUrl}`);
    }

    if (matchingRule) {
      const action = matchingRule.action || matchingRule.type;

      if (action === 'block') {
        this.sendBlockedResponse(res);
        logData.statusCode = 403;
        logData.responseSize = 0;
        logData.duration = Date.now() - startTime;
        this.db.record(logData);
        return;
      }

      if (action === 'redirect' && matchingRule.target) {
        res.writeHead(302, { 'Location': matchingRule.target });
        res.end();
        logData.statusCode = 302;
        logData.responseSize = 0;
        logData.duration = Date.now() - startTime;
        this.db.record(logData);
        return;
      }

      if (action === 'delay' && matchingRule.seconds) {
        const delayMs = matchingRule.seconds * 1000;
        console.log(`[${requestId}] Delaying ${delayMs}ms`);
        await new Promise(r => setTimeout(r, delayMs));
      }

      if (action === 'mock') {
        this.sendMockResponse(res, matchingRule);
        const mockBody = matchingRule.body ? Buffer.from(typeof matchingRule.body === 'string' ? matchingRule.body : JSON.stringify(matchingRule.body)) : Buffer.alloc(0);
        logData.statusCode = matchingRule.status || 200;
        logData.responseSize = mockBody.length;
        logData.responseBody = mockBody.length < 1024 * 1024 ? mockBody : null;
        logData.duration = Date.now() - startTime;
        this.db.record(logData);
        return;
      }
    }

    await this.rateLimiter.applyLatency(domain);

    if (this.rateLimiter.shouldDrop(domain)) {
      console.log(`[${requestId}] Dropping request to ${domain} (packet loss simulation)`);
      res.destroy();
      logData.statusCode = 0;
      logData.duration = Date.now() - startTime;
      this.db.record(logData);
      return;
    }

    try {
      const parsedUrl = new URL(fullUrl);
      const targetPort = parsedUrl.port || (isHttps ? 443 : 80);
      const targetHostname = parsedUrl.hostname;
      const path = parsedUrl.pathname + parsedUrl.search;

      const requestOptions = {
        hostname: targetHostname,
        port: targetPort,
        path,
        method,
        headers,
        rejectUnauthorized: false
      };

      console.log(`[${requestId}] ${method} ${fullUrl}`);

      const proxyReq = (isHttps ? https : http).request(requestOptions, (proxyRes) => {
        this.handleProxyResponse(requestId, proxyRes, res, startTime, logData, domain);
      });

      proxyReq.on('error', (err) => {
        console.error(`[${requestId}] Proxy request error: ${err.message}`);
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end(`Proxy Error: ${err.message}`);
        }
        logData.statusCode = 502;
        logData.duration = Date.now() - startTime;
        this.db.record(logData);
      });

      proxyReq.end(requestBody);

      req.on('abort', () => {
        proxyReq.destroy();
      });

    } catch (err) {
      console.error(`[${requestId}] Error: ${err.message}`);
      if (!res.headersSent) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end(`Bad Request: ${err.message}`);
      }
      logData.statusCode = 400;
      logData.duration = Date.now() - startTime;
      this.db.record(logData);
    }
  }

  handleProxyResponse(requestId, proxyRes, clientRes, startTime, logData, domain) {
    const statusCode = proxyRes.statusCode;
    const responseHeaders = { ...proxyRes.headers };
    delete responseHeaders['transfer-encoding'];
    delete responseHeaders['content-length'];

    const isChunked = proxyRes.headers['transfer-encoding'] === 'chunked';
    
    clientRes.writeHead(statusCode, responseHeaders);

    const bandwidthStream = this.rateLimiter.createBandwidthStream(domain);
    const responseChunks = [];
    let responseSize = 0;

    proxyRes.on('data', (chunk) => {
      responseSize += chunk.length;
      if (responseSize < 1024 * 1024) {
        responseChunks.push(chunk);
      }
    });

    proxyRes.on('end', () => {
      const duration = Date.now() - startTime;
      const responseBody = responseChunks.length > 0 ? Buffer.concat(responseChunks) : Buffer.alloc(0);
      
      logData.statusCode = statusCode;
      logData.responseSize = responseSize;
      logData.responseHeaders = responseHeaders;
      logData.responseBody = responseBody.length < 1024 * 1024 ? responseBody : null;
      logData.duration = duration;
      
      this.db.record(logData);
      
      this.checkAssertions(logData, responseBody, requestId);

      console.log(`[${requestId}] ${statusCode} ${responseSize} bytes ${duration}ms ${isChunked ? '(chunked)' : ''}`);
    });

    proxyRes.on('error', (err) => {
      console.error(`[${requestId}] Response error: ${err.message}`);
      clientRes.destroy();
    });

    proxyRes.pipe(bandwidthStream).pipe(clientRes);
  }

  async handleConnect(req, socket, head) {
    const startTime = Date.now();
    const requestId = Math.random().toString(36).slice(2, 10);
    const { hostname, port } = this.parseConnectTarget(req.url);
    const targetHost = hostname;
    const domain = hostname;

    console.log(`[${requestId}] CONNECT ${hostname}:${port}`);

    let matchingRule = null;
    if (this.rules) {
      matchingRule = this.rules.matchByDomain(hostname, 'CONNECT');
      if (!matchingRule) {
        const fakeUrl = `https://${hostname}:${port}/`;
        matchingRule = this.rules.match(fakeUrl, 'CONNECT');
      }
    }

    if (matchingRule) {
      const action = matchingRule.action || matchingRule.type;
      console.log(`[${requestId}] Rule matched for domain ${hostname}: ${action} (${matchingRule.name || 'unnamed'})`);

      if (action === 'block') {
        console.log(`[${requestId}] Blocking CONNECT to ${hostname}:${port}`);
        if (!socket.destroyed) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.end();
        }
        this.db.record({
          timestamp: startTime,
          method: 'CONNECT',
          url: `${hostname}:${port}`,
          statusCode: 403,
          requestSize: 0,
          responseSize: 0,
          duration: Date.now() - startTime,
          isHttps: 1,
          isMitm: 0
        });
        return;
      }

      if (action === 'delay' && matchingRule.seconds) {
        const delayMs = matchingRule.seconds * 1000;
        console.log(`[${requestId}] Delaying CONNECT ${delayMs}ms to ${hostname}:${port}`);
        await new Promise(r => setTimeout(r, delayMs));
      }
    }

    await this.rateLimiter.applyLatency(domain);

    if (this.rateLimiter.shouldDrop(domain)) {
      console.log(`[${requestId}] Dropping CONNECT to ${hostname}:${port} (packet loss simulation)`);
      if (!socket.destroyed) socket.destroy();
      this.db.record({
        timestamp: startTime,
        method: 'CONNECT',
        url: `${hostname}:${port}`,
        statusCode: 0,
        requestSize: 0,
        responseSize: 0,
        duration: Date.now() - startTime,
        isHttps: 1,
        isMitm: 0
      });
      return;
    }

    if (this.mitm && this.certManager) {
      this.handleMitmConnect(requestId, req, socket, head, hostname, port, startTime);
    } else {
      this.handleTunnelConnect(requestId, req, socket, head, hostname, port, startTime, domain);
    }
  }

  handleTunnelConnect(requestId, req, socket, head, hostname, port, startTime, domain) {
    const targetSocket = net.connect(port, hostname, () => {
      if (socket.destroyed) {
        targetSocket.destroy();
        return;
      }
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      
      const clientToServer = this.rateLimiter.createBandwidthStream(domain);
      const serverToClient = this.rateLimiter.createBandwidthStream(domain);
      
      let clientBytes = 0;
      let serverBytes = 0;
      
      clientToServer.on('data', (chunk) => { clientBytes += chunk.length; });
      serverToClient.on('data', (chunk) => { serverBytes += chunk.length; });
      
      socket.pipe(clientToServer).pipe(targetSocket);
      targetSocket.pipe(serverToClient).pipe(socket);
      
      const cleanup = () => {
        const duration = Date.now() - startTime;
        this.db.record({
          timestamp: startTime,
          method: 'CONNECT',
          url: `${hostname}:${port}`,
          statusCode: 200,
          requestSize: clientBytes,
          responseSize: serverBytes,
          duration,
          isHttps: 1,
          isMitm: 0
        });
        console.log(`[${requestId}] Tunnel closed: ${clientBytes}B / ${serverBytes}B, ${duration}ms`);
      };

      socket.on('end', cleanup);
      socket.on('error', (err) => { console.error(`[${requestId}] Socket error: ${err.message}`); cleanup(); });
      targetSocket.on('error', (err) => { console.error(`[${requestId}] Target error: ${err.message}`); if (!socket.destroyed) socket.end(); cleanup(); });
    });

    targetSocket.on('error', (err) => {
      console.error(`[${requestId}] Tunnel connect error: ${err.message}`);
      if (!socket.destroyed) {
        socket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        socket.end();
      }
    });

    socket.on('error', (err) => {
      console.error(`[${requestId}] Client socket error: ${err.message}`);
      targetSocket.destroy();
    });
  }

  handleMitmConnect(requestId, req, socket, head, hostname, port, startTime) {
    const cert = this.certManager.getCertificateForDomain(hostname);

    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');

    const tlsServer = tls.createServer(cert, (clientSocket) => {
      const parser = new HTTPParser();
      
      clientSocket.on('data', (data) => {
        parser.execute(data, (mitmReq) => {
          const mitmRes = new MITMResponse(clientSocket, mitmReq);
          this.handleHttpRequest(mitmReq, mitmRes, true, `${hostname}:${port}`);
        });
      });

      clientSocket.on('error', (err) => {
        console.error(`[${requestId}] MITM client error: ${err.message}`);
      });
    });

    tlsServer.on('error', (err) => {
      console.error(`[${requestId}] MITM server error: ${err.message}`);
      if (!socket.destroyed) socket.end();
    });

    tlsServer.listen(0, '127.0.0.1', () => {
      const localPort = tlsServer.address().port;
      const mitmClient = tls.connect(localPort, '127.0.0.1', { rejectUnauthorized: false }, () => {
        socket.pipe(mitmClient);
        mitmClient.pipe(socket);
      });

      mitmClient.on('error', (err) => {
        console.error(`[${requestId}] MITM client connect error: ${err.message}`);
        if (!socket.destroyed) socket.end();
        tlsServer.close();
      });

      socket.on('end', () => {
        mitmClient.end();
        tlsServer.close();
      });

      socket.on('error', () => {
        mitmClient.destroy();
        tlsServer.close();
      });
    });

    setTimeout(() => {
      if (tlsServer.listening) {
        tlsServer.close();
      }
    }, 300000);
  }

  parseConnectTarget(url) {
    const [host, portStr] = url.split(':');
    return {
      hostname: host,
      port: parseInt(portStr) || 443
    };
  }

  extractDomain(url) {
    try {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        return new URL(url).hostname;
      }
      const parts = url.split('/')[0];
      return parts.split(':')[0];
    } catch {
      return url;
    }
  }

  checkAssertions(logData, responseBody, requestId) {
    try {
      const assertions = this.db.getAssertions();
      if (!assertions || assertions.length === 0) return;

      for (const assertion of assertions) {
        if (!this.urlMatches(logData.url, assertion.pattern)) continue;

        if (assertion.status_code !== null) {
          if (logData.statusCode !== assertion.status_code) {
            this.db.addViolation(
              null,
              assertion.id,
              logData.url,
              'status_code',
              String(assertion.status_code),
              String(logData.statusCode)
            );
            console.log(`[${requestId}] ⚠️  Assertion violated: expected status ${assertion.status_code}, got ${logData.statusCode}`);
          }
        }

        if (assertion.body_contains !== null && responseBody) {
          try {
            const bodyStr = responseBody.toString('utf8');
            if (!bodyStr.includes(assertion.body_contains)) {
              this.db.addViolation(
                null,
                assertion.id,
                logData.url,
                'body_contains',
                assertion.body_contains,
                bodyStr.slice(0, 200)
              );
              console.log(`[${requestId}] ⚠️  Assertion violated: body does not contain "${assertion.body_contains}"`);
            }
          } catch (e) {}
        }

        if (assertion.max_duration !== null) {
          if (logData.duration > assertion.max_duration) {
            this.db.addViolation(
              null,
              assertion.id,
              logData.url,
              'max_duration',
              `${assertion.max_duration}ms`,
              `${logData.duration}ms`
            );
            console.log(`[${requestId}] ⚠️  Assertion violated: expected max duration ${assertion.max_duration}ms, got ${logData.duration}ms`);
          }
        }
      }
    } catch (err) {
      console.error(`[${requestId}] Assertion check error: ${err.message}`);
    }
  }

  urlMatches(url, pattern) {
    try {
      if (pattern.startsWith('*') || pattern.includes('*')) {
        const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
        return regex.test(url);
      }
      return url.includes(pattern);
    } catch {
      return url.includes(pattern);
    }
  }

  sendBlockedResponse(res) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 Forbidden - Blocked by proxy rules');
  }

  sendMockResponse(res, rule) {
    const status = rule.status || 200;
    const headers = rule.headers || { 'Content-Type': 'application/json' };
    const body = rule.body;
    
    res.writeHead(status, headers);
    
    if (body !== undefined && body !== null) {
      const bodyStr = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
      res.end(bodyStr);
    } else {
      res.end();
    }
  }

  onError(err) {
    console.error(`Proxy server error: ${err.message}`);
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server.listen(this.port, () => {
        console.log('\n' + '='.repeat(60));
        console.log('  HWJ Proxy Server');
        console.log('='.repeat(60));
        console.log(`  Listening on port: ${this.port}`);
        console.log(`  MITM mode: ${this.mitm ? 'enabled' : 'disabled'}`);
        console.log(`  Data directory: ${this.dataDir}`);
        if (this.rulesPath) {
          console.log(`  Rules file: ${this.rulesPath}`);
        }
        console.log('='.repeat(60) + '\n');
        resolve();
      });

      this.server.on('error', reject);
    });
  }

  stop() {
    return new Promise((resolve) => {
      this.server.close(() => {
        if (this.rules) this.rules.close();
        this.db.close();
        resolve();
      });
    });
  }
}

class HTTPParser {
  constructor() {
    this.buffer = Buffer.alloc(0);
    this.onRequest = null;
  }

  execute(data, callback) {
    this.buffer = Buffer.concat([this.buffer, data]);
    this.onRequest = callback;
    this.parse();
  }

  parse() {
    while (this.buffer.length > 0) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;

      const headerStr = this.buffer.slice(0, headerEnd).toString('utf8');
      const lines = headerStr.split('\r\n');
      const [method, path, httpVersion] = lines[0].split(' ');

      const headers = {};
      for (let i = 1; i < lines.length; i++) {
        const colon = lines[i].indexOf(':');
        if (colon !== -1) {
          const key = lines[i].slice(0, colon).trim().toLowerCase();
          const value = lines[i].slice(colon + 1).trim();
          headers[key] = value;
        }
      }

      const bodyStart = headerEnd + 4;
      let body = Buffer.alloc(0);
      let consumed = bodyStart;

      if (headers['transfer-encoding'] === 'chunked') {
        const result = this.parseChunkedBody(bodyStart);
        if (result.body) {
          body = result.body;
          consumed = result.consumed;
        } else {
          return;
        }
      } else if (headers['content-length']) {
        const contentLength = parseInt(headers['content-length']);
        if (this.buffer.length < bodyStart + contentLength) return;
        body = this.buffer.slice(bodyStart, bodyStart + contentLength);
        consumed = bodyStart + contentLength;
      }

      this.buffer = this.buffer.slice(consumed);

      const req = {
        method,
        url: path,
        httpVersion,
        headers,
        _body: body,
        async *[Symbol.asyncIterator]() {
          if (body.length > 0) yield body;
        }
      };

      if (this.onRequest) {
        this.onRequest(req);
      }
    }
  }

  parseChunkedBody(start) {
    let pos = start;
    const chunks = [];
    let totalSize = 0;

    while (true) {
      const sizeEnd = this.buffer.indexOf('\r\n', pos);
      if (sizeEnd === -1) return null;

      const sizeLine = this.buffer.slice(pos, sizeEnd).toString('utf8');
      const chunkSize = parseInt(sizeLine.split(';')[0].trim(), 16);

      if (isNaN(chunkSize)) return null;

      pos = sizeEnd + 2;

      if (chunkSize === 0) {
        const trailerEnd = this.buffer.indexOf('\r\n\r\n', pos);
        if (trailerEnd === -1) return null;
        return {
          body: Buffer.concat(chunks),
          consumed: trailerEnd + 4
        };
      }

      if (this.buffer.length < pos + chunkSize + 2) return null;

      chunks.push(this.buffer.slice(pos, pos + chunkSize));
      totalSize += chunkSize;
      pos += chunkSize + 2;
    }
  }
}

class MITMResponse {
  constructor(socket, request) {
    this.socket = socket;
    this.headersSent = false;
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
  }

  writeHead(statusCode, headers = {}) {
    this.statusCode = statusCode;
    this.headers = { ...headers };
    this.headersSent = true;
    
    let response = `HTTP/1.1 ${statusCode} ${http.STATUS_CODES[statusCode] || 'OK'}\r\n`;
    for (const [key, value] of Object.entries(this.headers)) {
      response += `${key}: ${value}\r\n`;
    }
    response += '\r\n';
    this.socket.write(response);
  }

  write(chunk) {
    if (!this.headersSent) {
      this.writeHead(this.statusCode);
    }
    this.socket.write(chunk);
  }

  end(chunk) {
    if (!this.headersSent) {
      this.writeHead(this.statusCode);
    }
    if (chunk) {
      this.socket.write(chunk);
    }
    this.socket.end();
  }

  setHeader(name, value) {
    this.headers[name] = value;
  }

  getHeader(name) {
    return this.headers[name];
  }

  removeHeader(name) {
    delete this.headers[name];
  }
}

module.exports = ProxyServer;
