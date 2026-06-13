class StatsPresenter {
  constructor(database) {
    this.db = database;
  }

  formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  formatDuration(ms) {
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  }

  printStats() {
    const stats = this.db.getStats();
    const qps = this.db.getQPS(60);
    const totalQPS = qps.reduce((sum, b) => sum + b.count, 0);
    const avgQPS = totalQPS / 60;

    console.log('\n' + '='.repeat(80));
    console.log('  PROXY STATISTICS');
    console.log('='.repeat(80));

    console.log('\n  📊 OVERVIEW');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  Total Requests:   ${stats.totalRequests.toLocaleString()}`);
    console.log(`  Total Traffic:    ${this.formatBytes(stats.totalTraffic)}`);
    console.log(`  Avg Duration:     ${this.formatDuration(stats.avgDuration)}`);
    console.log(`  Current QPS:      ${avgQPS.toFixed(2)} req/s (last 60s)`);

    console.log('\n  🌐 BY DOMAIN (Top 20)');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${'Domain'.padEnd(40)} ${'Requests'.padStart(10)} ${'Traffic'.padStart(15)}`);
    console.log('  ' + '─'.repeat(77));
    for (const d of stats.byDomain) {
      console.log(`  ${d.domain.padEnd(40)} ${String(d.count).padStart(10)} ${this.formatBytes(d.bytes).padStart(15)}`);
    }

    console.log('\n  📈 BY STATUS CODE');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${'Status'.padEnd(10)} ${'Count'.padStart(10)} ${'Bar'.padEnd(30)}`);
    console.log('  ' + '─'.repeat(77));
    const maxCount = Math.max(...stats.byStatus.map(s => s.count), 1);
    for (const s of stats.byStatus) {
      const bar = '█'.repeat(Math.round((s.count / maxCount) * 30));
      console.log(`  ${String(s.status_code).padEnd(10)} ${String(s.count).padStart(10)} ${bar}`);
    }

    console.log('\n  🐢 TOP 10 SLOWEST REQUESTS');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${'Duration'.padStart(10)} ${'Size'.padStart(12)} ${'Status'.padStart(8)}  URL`);
    console.log('  ' + '─'.repeat(77));
    for (const r of stats.slowest) {
      const url = r.url.length > 50 ? r.url.slice(0, 47) + '...' : r.url;
      console.log(`  ${this.formatDuration(r.duration).padStart(10)} ${this.formatBytes(r.response_size).padStart(12)} ${String(r.status_code || '-').padStart(8)}  ${url}`);
    }

    console.log('\n  📦 TOP 10 LARGEST RESPONSES');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    console.log(`  ${'Size'.padStart(12)} ${'Duration'.padStart(10)} ${'Status'.padStart(8)}  URL`);
    console.log('  ' + '─'.repeat(77));
    for (const r of stats.largest) {
      const url = r.url.length > 50 ? r.url.slice(0, 47) + '...' : r.url;
      console.log(`  ${this.formatBytes(r.response_size).padStart(12)} ${this.formatDuration(r.duration).padStart(10)} ${String(r.status_code || '-').padStart(8)}  ${url}`);
    }

    console.log('\n  ⚡ REAL-TIME QPS (Last 60 Seconds)');
    console.log('  ──────────────────────────────────────────────────────────────────────────────');
    const maxQPS = Math.max(...qps.map(b => b.count), 1);
    for (let i = 59; i >= 0; i--) {
      if (i % 5 === 0) {
        const bucket = qps[i];
        const bar = '█'.repeat(Math.round((bucket.count / maxQPS) * 50));
        console.log(`  ${bucket.time} | ${String(bucket.count).padStart(3)} | ${bar}`);
      }
    }

    console.log('\n' + '='.repeat(80) + '\n');
  }
}

module.exports = StatsPresenter;
