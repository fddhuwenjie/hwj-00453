const fs = require('fs');
const path = require('path');
const { URL } = require('url');

class HarExporter {
  constructor(db) {
    this.db = db;
  }

  export(options) {
    const {
      output = 'proxy-traffic.har',
      domain,
      startTime,
      endTime,
      limit = 1000
    } = options;

    console.log('\n' + '='.repeat(80));
    console.log('  EXPORT HAR');
    console.log('='.repeat(80));

    const filters = {};
    if (domain) filters.domain = domain;
    if (startTime) filters.startTime = startTime;
    if (endTime) filters.endTime = endTime;
    filters.limit = limit;

    const records = this.db.query(filters);
    if (records.length === 0) {
      console.error('No records found for the given filters');
      return null;
    }

    console.log(`  Found ${records.length} records to export`);

    const har = this.buildHar(records);
    const outputPath = path.resolve(output);
    fs.writeFileSync(outputPath, JSON.stringify(har, null, 2));

    console.log(`  Exported to: ${outputPath}`);
    console.log(`  Format: HAR 1.2 (compatible with Chrome DevTools)`);
    console.log('='.repeat(80) + '\n');

    return har;
  }

  buildHar(records) {
    const sorted = records.sort((a, b) => a.timestamp - b.timestamp);
    const firstEntry = sorted[0];
    const lastEntry = sorted[sorted.length - 1];

    const entries = sorted.map(r => this.buildEntry(r));

    return {
      log: {
        version: '1.2',
        creator: {
          name: 'HWJ Proxy',
          version: '1.0.0'
        },
        pages: [
          {
            startedDateTime: new Date(firstEntry.timestamp).toISOString(),
            id: 'page_1',
            title: 'Proxy Traffic Export',
            pageTimings: {
              onContentLoad: -1,
              onLoad: -1
            }
          }
        ],
        entries
      }
    };
  }

  buildEntry(record) {
    const isHttps = record.url.startsWith('https://');
    const parsedUrl = new URL(record.url);
    
    const requestHeaders = this.parseHeaders(record.request_headers);
    const responseHeaders = this.parseHeaders(record.response_headers);
    
    const requestBody = record.request_body ? this.bodyToText(record.request_body) : '';
    const responseBody = record.response_body ? this.bodyToText(record.response_body) : '';
    
    const duration = record.duration || 0;
    const wait = duration > 0 ? duration - 1 : 0;

    const entry = {
      startedDateTime: new Date(record.timestamp).toISOString(),
      time: duration,
      request: {
        method: record.method,
        url: record.url,
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: requestHeaders,
        queryString: this.parseQueryString(parsedUrl),
        headersSize: this.estimateHeadersSize(requestHeaders),
        bodySize: record.request_size || 0
      },
      response: {
        status: record.status_code || 0,
        statusText: record.status_code ? this.getStatusText(record.status_code) : '',
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: responseHeaders,
        content: {
          size: record.response_size || 0,
          mimeType: responseHeaders.find(h => h.name.toLowerCase() === 'content-type')?.value || 'application/octet-stream',
          text: responseBody.length < 1024 * 1024 ? responseBody : undefined
        },
        redirectURL: '',
        headersSize: this.estimateHeadersSize(responseHeaders),
        bodySize: record.response_size || 0
      },
      cache: {},
      timings: {
        blocked: 0,
        dns: -1,
        connect: -1,
        send: 1,
        wait: Math.max(0, wait),
        receive: 1,
        ssl: -1
      },
      serverIPAddress: parsedUrl.hostname,
      connection: record.id?.toString() || '',
      pageref: 'page_1'
    };

    if (requestBody && requestBody.length < 1024 * 1024) {
      entry.request.postData = {
        mimeType: requestHeaders.find(h => h.name.toLowerCase() === 'content-type')?.value || 'application/octet-stream',
        text: requestBody
      };
    }

    if (record.is_mitm) {
      entry._isMitm = true;
    }

    return entry;
  }

  parseHeaders(headers) {
    if (!headers) return [];
    const obj = typeof headers === 'string' ? JSON.parse(headers) : headers;
    return Object.entries(obj).map(([name, value]) => ({ name, value: String(value) }));
  }

  parseQueryString(url) {
    const params = [];
    const searchParams = url.searchParams;
    for (const [name, value] of searchParams) {
      params.push({ name, value });
    }
    return params;
  }

  bodyToText(body) {
    if (!body) return '';
    if (Buffer.isBuffer(body)) {
      try {
        return body.toString('utf8');
      } catch (e) {
        return '';
      }
    }
    return String(body);
  }

  estimateHeadersSize(headers) {
    let size = 0;
    for (const h of headers) {
      size += h.name.length + h.value.length + 4;
    }
    return size;
  }

  getStatusText(code) {
    const statusTexts = {
      100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created',
      202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content',
      205: 'Reset Content', 206: 'Partial Content', 300: 'Multiple Choices',
      301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified',
      305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
      400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden',
      404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable',
      407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict',
      410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed',
      413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type',
      416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: 'I\'m a teapot',
      421: 'Misdirected Request', 422: 'Unprocessable Entity', 423: 'Locked',
      424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required',
      428: 'Precondition Required', 429: 'Too Many Requests',
      431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
      500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway',
      503: 'Service Unavailable', 504: 'Gateway Timeout',
      505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates',
      507: 'Insufficient Storage', 508: 'Loop Detected',
      510: 'Not Extended', 511: 'Network Authentication Required'
    };
    return statusTexts[code] || 'Unknown';
  }
}

module.exports = HarExporter;
