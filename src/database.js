const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

class ProxyDatabase {
  constructor(dbPath) {
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    this.db = new Database(dbPath);
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        method TEXT NOT NULL,
        url TEXT NOT NULL,
        domain TEXT NOT NULL,
        status_code INTEGER,
        request_size INTEGER DEFAULT 0,
        response_size INTEGER DEFAULT 0,
        duration INTEGER DEFAULT 0,
        request_body BLOB,
        response_body BLOB,
        is_https INTEGER DEFAULT 0,
        is_mitm INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_timestamp ON requests(timestamp);
      CREATE INDEX IF NOT EXISTS idx_domain ON requests(domain);
      CREATE INDEX IF NOT EXISTS idx_status ON requests(status_code);
    `);

    this.insertStmt = this.db.prepare(`
      INSERT INTO requests (
        timestamp, method, url, domain, status_code,
        request_size, response_size, duration,
        request_body, response_body, is_https, is_mitm
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  }

  record(data) {
    const now = Date.now();
    const domain = this.extractDomain(data.url);
    this.insertStmt.run(
      data.timestamp || now,
      data.method,
      data.url,
      domain,
      data.statusCode || null,
      data.requestSize || 0,
      data.responseSize || 0,
      data.duration || 0,
      data.requestBody || null,
      data.responseBody || null,
      data.isHttps ? 1 : 0,
      data.isMitm ? 1 : 0
    );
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

  query(filters = {}) {
    let sql = 'SELECT * FROM requests WHERE 1=1';
    const params = [];

    if (filters.domain) {
      sql += ' AND domain LIKE ?';
      params.push(`%${filters.domain}%`);
    }
    if (filters.statusCode) {
      sql += ' AND status_code = ?';
      params.push(filters.statusCode);
    }
    if (filters.startTime) {
      sql += ' AND timestamp >= ?';
      params.push(filters.startTime);
    }
    if (filters.endTime) {
      sql += ' AND timestamp <= ?';
      params.push(filters.endTime);
    }

    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(filters.limit || 100);

    return this.db.prepare(sql).all(...params);
  }

  getStats() {
    const total = this.db.prepare('SELECT COUNT(*) as count, SUM(request_size + response_size) as bytes, AVG(duration) as avg_duration FROM requests').get();
    const byDomain = this.db.prepare('SELECT domain, COUNT(*) as count, SUM(request_size + response_size) as bytes FROM requests GROUP BY domain ORDER BY count DESC LIMIT 20').all();
    const byStatus = this.db.prepare('SELECT status_code, COUNT(*) as count FROM requests WHERE status_code IS NOT NULL GROUP BY status_code ORDER BY count DESC').all();
    const slowest = this.db.prepare('SELECT method, url, status_code, duration, response_size FROM requests ORDER BY duration DESC LIMIT 10').all();
    const largest = this.db.prepare('SELECT method, url, status_code, duration, response_size FROM requests ORDER BY response_size DESC LIMIT 10').all();

    return {
      totalRequests: total.count || 0,
      totalTraffic: total.bytes || 0,
      avgDuration: Math.round(total.avg_duration || 0),
      byDomain,
      byStatus,
      slowest,
      largest
    };
  }

  getQPS(seconds = 60) {
    const now = Date.now();
    const startTime = now - seconds * 1000;
    const buckets = this.db.prepare(`
      SELECT 
        CAST(timestamp / 1000 AS INTEGER) as second,
        COUNT(*) as count
      FROM requests 
      WHERE timestamp >= ? 
      GROUP BY second 
      ORDER BY second DESC
    `).all(startTime);

    const result = [];
    for (let i = 0; i < seconds; i++) {
      const targetSecond = Math.floor(now / 1000) - i;
      const bucket = buckets.find(b => b.second === targetSecond);
      result.push({
        time: new Date(targetSecond * 1000).toLocaleTimeString(),
        count: bucket ? bucket.count : 0
      });
    }
    return result;
  }

  close() {
    this.db.close();
  }
}

module.exports = ProxyDatabase;
