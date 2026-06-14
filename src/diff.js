const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const RESET = '\x1b[0m';

class RequestDiff {
  constructor(db) {
    this.db = db;
  }

  diffById(id1, id2) {
    const req1 = this.db.getById(id1);
    const req2 = this.db.getById(id2);

    if (!req1) {
      console.error(`Request with id ${id1} not found`);
      return null;
    }
    if (!req2) {
      console.error(`Request with id ${id2} not found`);
      return null;
    }

    return this.diffRequests(req1, req2);
  }

  diffByUrl(url) {
    const records = this.db.queryByUrl(url, 2);
    if (records.length < 2) {
      console.error(`Need at least 2 records for URL ${url}, found ${records.length}`);
      return null;
    }
    return this.diffRequests(records[1], records[0]);
  }

  diffRequests(req1, req2) {
    console.log('\n' + '='.repeat(100));
    console.log('  REQUEST DIFF');
    console.log('='.repeat(100));
    console.log(`  Request 1: #${req1.id} at ${new Date(req1.timestamp).toLocaleString()}`);
    console.log(`  Request 2: #${req2.id} at ${new Date(req2.timestamp).toLocaleString()}`);
    console.log(`  URL: ${req1.url}`);
    console.log('='.repeat(100));

    const differences = [];

    this.printSectionHeader('BASIC INFO');
    this.diffField('Method', req1.method, req2.method, differences);
    this.diffField('URL', req1.url, req2.url, differences);
    this.diffField('Status Code', req1.status_code, req2.status_code, differences);
    this.diffField('Duration', `${req1.duration}ms`, `${req2.duration}ms`, differences);
    this.diffField('Request Size', this.formatBytes(req1.request_size), this.formatBytes(req2.request_size), differences);
    this.diffField('Response Size', this.formatBytes(req1.response_size), this.formatBytes(req2.response_size), differences);

    this.printSectionHeader('REQUEST HEADERS');
    this.diffHeaders(req1.request_headers || {}, req2.request_headers || {}, differences, 'Request');

    this.printSectionHeader('RESPONSE HEADERS');
    this.diffHeaders(req1.response_headers || {}, req2.response_headers || {}, differences, 'Response');

    this.printSectionHeader('REQUEST BODY');
    this.diffBody(req1.request_body, req2.request_body, differences, 'Request');

    this.printSectionHeader('RESPONSE BODY');
    this.diffBody(req1.response_body, req2.response_body, differences, 'Response');

    console.log('\n' + '='.repeat(100));
    console.log(`  SUMMARY: ${differences.length} differences found`);
    console.log('='.repeat(100) + '\n');

    return {
      request1: req1,
      request2: req2,
      differences,
      differenceCount: differences.length
    };
  }

  diffField(name, val1, val2, differences) {
    const str1 = String(val1 ?? 'null');
    const str2 = String(val2 ?? 'null');
    if (str1 !== str2) {
      console.log(`  ${name.padEnd(20)} ${RED}- ${str1}${RESET}`);
      console.log(`  ${''.padEnd(20)} ${GREEN}+ ${str2}${RESET}`);
      differences.push({ type: 'field', field: name, oldValue: val1, newValue: val2 });
    } else {
      console.log(`  ${name.padEnd(20)} ${str1}`);
    }
  }

  diffHeaders(h1, h2, differences, prefix) {
    const allKeys = new Set([...Object.keys(h1), ...Object.keys(h2)]);
    const sortedKeys = Array.from(allKeys).sort();

    for (const key of sortedKeys) {
      const v1 = h1[key];
      const v2 = h2[key];
      const str1 = String(v1 ?? 'null');
      const str2 = String(v2 ?? 'null');

      if (v1 === undefined) {
        console.log(`  ${key.padEnd(30)} ${GREEN}+ ${str2}${RESET}`);
        differences.push({ type: 'header', direction: 'added', header: key, value: v2 });
      } else if (v2 === undefined) {
        console.log(`  ${key.padEnd(30)} ${RED}- ${str1}${RESET}`);
        differences.push({ type: 'header', direction: 'removed', header: key, value: v1 });
      } else if (str1 !== str2) {
        console.log(`  ${key.padEnd(30)} ${RED}- ${str1}${RESET}`);
        console.log(`  ${''.padEnd(30)} ${GREEN}+ ${str2}${RESET}`);
        differences.push({ type: 'header', direction: 'modified', header: key, oldValue: v1, newValue: v2 });
      } else {
        console.log(`  ${key.padEnd(30)} ${str1}`);
      }
    }

    if (sortedKeys.length === 0) {
      console.log(`  (no headers)`);
    }
  }

  diffBody(b1, b2, differences, prefix) {
    const s1 = this.bodyToString(b1);
    const s2 = this.bodyToString(b2);

    if (s1 === s2) {
      if (s1) {
        const preview = s1.length > 200 ? s1.slice(0, 197) + '...' : s1;
        console.log(`  ${preview}`);
      } else {
        console.log(`  (empty body)`);
      }
      return;
    }

    try {
      const obj1 = s1 ? JSON.parse(s1) : null;
      const obj2 = s2 ? JSON.parse(s2) : null;
      if (obj1 && obj2 && typeof obj1 === 'object' && typeof obj2 === 'object') {
        this.diffJsonObject(obj1, obj2, differences, prefix);
        return;
      }
    } catch (e) {}

    const lines1 = s1.split('\n');
    const lines2 = s2.split('\n');
    const maxLines = Math.max(lines1.length, lines2.length);

    for (let i = 0; i < maxLines; i++) {
      const line1 = lines1[i];
      const line2 = lines2[i];

      if (line1 === undefined) {
        console.log(`  ${GREEN}+ ${line2}${RESET}`);
      } else if (line2 === undefined) {
        console.log(`  ${RED}- ${line1}${RESET}`);
      } else if (line1 !== line2) {
        console.log(`  ${RED}- ${line1}${RESET}`);
        console.log(`  ${GREEN}+ ${line2}${RESET}`);
      } else {
        console.log(`    ${line1}`);
      }
    }

    differences.push({ type: 'body', direction: 'modified', oldValue: s1, newValue: s2 });
  }

  diffJsonObject(obj1, obj2, differences, prefix, path = '') {
    const keys1 = Object.keys(obj1 || {});
    const keys2 = Object.keys(obj2 || {});
    const allKeys = new Set([...keys1, ...keys2]);

    for (const key of Array.from(allKeys).sort()) {
      const fullPath = path ? `${path}.${key}` : key;
      const v1 = obj1 ? obj1[key] : undefined;
      const v2 = obj2 ? obj2[key] : undefined;

      if (v1 === undefined) {
        console.log(`  ${fullPath.padEnd(30)} ${GREEN}+ ${JSON.stringify(v2)}${RESET}`);
        differences.push({ type: 'body-field', direction: 'added', field: fullPath, value: v2 });
      } else if (v2 === undefined) {
        console.log(`  ${fullPath.padEnd(30)} ${RED}- ${JSON.stringify(v1)}${RESET}`);
        differences.push({ type: 'body-field', direction: 'removed', field: fullPath, value: v1 });
      } else if (typeof v1 === 'object' && typeof v2 === 'object' && v1 !== null && v2 !== null) {
        if (Array.isArray(v1) && Array.isArray(v2)) {
          this.diffJsonArray(v1, v2, differences, fullPath);
        } else {
          this.diffJsonObject(v1, v2, differences, prefix, fullPath);
        }
      } else if (JSON.stringify(v1) !== JSON.stringify(v2)) {
        console.log(`  ${fullPath.padEnd(30)} ${RED}- ${JSON.stringify(v1)}${RESET}`);
        console.log(`  ${''.padEnd(30)} ${GREEN}+ ${JSON.stringify(v2)}${RESET}`);
        differences.push({ type: 'body-field', direction: 'modified', field: fullPath, oldValue: v1, newValue: v2 });
      } else {
        console.log(`  ${fullPath.padEnd(30)} ${JSON.stringify(v1)}`);
      }
    }
  }

  diffJsonArray(arr1, arr2, differences, path) {
    const maxLen = Math.max(arr1.length, arr2.length);
    for (let i = 0; i < maxLen; i++) {
      const fullPath = `${path}[${i}]`;
      const v1 = arr1[i];
      const v2 = arr2[i];

      if (v1 === undefined) {
        console.log(`  ${fullPath.padEnd(30)} ${GREEN}+ ${JSON.stringify(v2)}${RESET}`);
        differences.push({ type: 'body-field', direction: 'added', field: fullPath, value: v2 });
      } else if (v2 === undefined) {
        console.log(`  ${fullPath.padEnd(30)} ${RED}- ${JSON.stringify(v1)}${RESET}`);
        differences.push({ type: 'body-field', direction: 'removed', field: fullPath, value: v1 });
      } else if (typeof v1 === 'object' && typeof v2 === 'object' && v1 !== null && v2 !== null) {
        this.diffJsonObject(v1, v2, differences, '', fullPath);
      } else if (JSON.stringify(v1) !== JSON.stringify(v2)) {
        console.log(`  ${fullPath.padEnd(30)} ${RED}- ${JSON.stringify(v1)}${RESET}`);
        console.log(`  ${''.padEnd(30)} ${GREEN}+ ${JSON.stringify(v2)}${RESET}`);
        differences.push({ type: 'body-field', direction: 'modified', field: fullPath, oldValue: v1, newValue: v2 });
      } else {
        console.log(`  ${fullPath.padEnd(30)} ${JSON.stringify(v1)}`);
      }
    }
  }

  bodyToString(body) {
    if (!body) return '';
    if (Buffer.isBuffer(body)) {
      try {
        return body.toString('utf8');
      } catch (e) {
        return '[binary data]';
      }
    }
    return String(body);
  }

  formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  printSectionHeader(name) {
    console.log();
    console.log(`  ${YELLOW}${name}${RESET}`);
    console.log('  ' + '─'.repeat(98));
  }
}

module.exports = RequestDiff;
