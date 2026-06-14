const http = require('http');
const fs = require('fs');
const path = require('path');

class DashboardServer {
  constructor(db, rulesPath = null) {
    this.db = db;
    this.rulesPath = rulesPath;
    this.port = 9453;
    this.server = null;
  }

  start() {
    this.server = http.createServer((req, res) => {
      const url = req.url.split('?')[0];
      
      if (url === '/' || url === '/index.html') {
        this.serveHtml(res);
      } else if (url === '/api/data') {
        this.serveApiData(res);
      } else if (url === '/api/rules') {
        this.serveRulesData(res);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
      }
    });

    return new Promise((resolve, reject) => {
      this.server.listen(this.port, () => {
        console.log('\n' + '='.repeat(80));
        console.log('  DASHBOARD SERVER');
        console.log('='.repeat(80));
        console.log(`  Dashboard running at: http://localhost:${this.port}`);
        console.log(`  Auto-refresh: every 5 seconds`);
        console.log('='.repeat(80) + '\n');
        resolve();
      });

      this.server.on('error', reject);
    });
  }

  stop() {
    if (this.server) {
      this.server.close();
    }
  }

  serveHtml(res) {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>HWJ Proxy Dashboard</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0f172a;
      color: #e2e8f0;
      padding: 20px;
    }
    .header {
      text-align: center;
      margin-bottom: 30px;
      padding: 20px;
      background: linear-gradient(135deg, #1e293b, #334155);
      border-radius: 12px;
    }
    .header h1 {
      font-size: 2rem;
      margin-bottom: 10px;
      background: linear-gradient(90deg, #60a5fa, #a78bfa);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .header .refresh-info {
      color: #94a3b8;
      font-size: 0.9rem;
    }
    .status-dot {
      display: inline-block;
      width: 10px;
      height: 10px;
      background: #22c55e;
      border-radius: 50%;
      margin-right: 8px;
      animation: pulse 2s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
      gap: 20px;
      margin-bottom: 20px;
    }
    .card {
      background: #1e293b;
      border-radius: 12px;
      padding: 20px;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.3);
    }
    .card h2 {
      font-size: 1.2rem;
      margin-bottom: 20px;
      color: #60a5fa;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .card h2 .icon {
      font-size: 1.4rem;
    }
    .stats-overview {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 15px;
      margin-bottom: 20px;
    }
    .stat-box {
      background: #334155;
      padding: 15px;
      border-radius: 8px;
      text-align: center;
    }
    .stat-box .value {
      font-size: 1.8rem;
      font-weight: bold;
      color: #60a5fa;
    }
    .stat-box .label {
      font-size: 0.85rem;
      color: #94a3b8;
      margin-top: 5px;
    }
    .table-container {
      overflow-x: auto;
      max-height: 500px;
      overflow-y: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.85rem;
    }
    thead {
      position: sticky;
      top: 0;
      background: #334155;
    }
    th, td {
      padding: 10px 12px;
      text-align: left;
      border-bottom: 1px solid #475569;
    }
    th {
      font-weight: 600;
      color: #94a3b8;
      text-transform: uppercase;
      font-size: 0.75rem;
    }
    tr:hover {
      background: #334155;
    }
    .method {
      padding: 3px 8px;
      border-radius: 4px;
      font-weight: 600;
      font-size: 0.75rem;
    }
    .method.GET { background: #065f46; color: #6ee7b7; }
    .method.POST { background: #0369a1; color: #7dd3fc; }
    .method.PUT { background: #92400e; color: #fcd34d; }
    .method.DELETE { background: #991b1b; color: #fca5a5; }
    .method.PATCH { background: #581c87; color: #d8b4fe; }
    .status {
      padding: 3px 8px;
      border-radius: 4px;
      font-weight: 600;
      font-size: 0.75rem;
    }
    .status.ok { background: #065f46; color: #6ee7b7; }
    .status.redirect { background: #92400e; color: #fcd34d; }
    .status.error { background: #991b1b; color: #fca5a5; }
    .duration {
      font-family: 'Courier New', monospace;
    }
    .url-cell {
      max-width: 300px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: 'Courier New', monospace;
    }
    .rule-item {
      padding: 12px;
      background: #334155;
      border-radius: 8px;
      margin-bottom: 10px;
    }
    .rule-name {
      font-weight: 600;
      color: #60a5fa;
      margin-bottom: 5px;
    }
    .rule-action {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .rule-action.block { background: #991b1b; color: #fca5a5; }
    .rule-action.redirect { background: #92400e; color: #fcd34d; }
    .rule-action.mock { background: #0369a1; color: #7dd3fc; }
    .rule-action.delay { background: #581c87; color: #d8b4fe; }
    .rule-pattern {
      font-size: 0.8rem;
      color: #94a3b8;
      font-family: 'Courier New', monospace;
      margin-top: 5px;
    }
    .chart-container {
      height: 300px;
      position: relative;
    }
    .assertion-item {
      padding: 10px;
      background: #334155;
      border-radius: 6px;
      margin-bottom: 8px;
      font-size: 0.85rem;
    }
    .assertion-pattern {
      color: #60a5fa;
      font-family: 'Courier New', monospace;
      margin-bottom: 4px;
    }
    .assertion-conditions {
      color: #94a3b8;
      font-size: 0.8rem;
    }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: #1e293b; }
    ::-webkit-scrollbar-thumb { background: #475569; border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: #64748b; }
  </style>
</head>
<body>
  <div class="header">
    <h1><span class="status-dot"></span>HWJ Proxy Dashboard</h1>
    <div class="refresh-info">Auto-refreshes every 5 seconds • Last update: <span id="lastUpdate">-</span></div>
  </div>

  <div class="stats-overview">
    <div class="stat-box">
      <div class="value" id="totalRequests">-</div>
      <div class="label">Total Requests</div>
    </div>
    <div class="stat-box">
      <div class="value" id="totalTraffic">-</div>
      <div class="label">Total Traffic</div>
    </div>
    <div class="stat-box">
      <div class="value" id="avgDuration">-</div>
      <div class="label">Avg Duration</div>
    </div>
    <div class="stat-box">
      <div class="value" id="activeRules">-</div>
      <div class="label">Active Rules</div>
    </div>
    <div class="stat-box">
      <div class="value" id="assertions">-</div>
      <div class="label">Assertions</div>
    </div>
  </div>

  <div class="grid">
    <div class="card" style="grid-column: span 2;">
      <h2><span class="icon">📋</span> Recent Requests (Last 100)</h2>
      <div class="table-container">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Method</th>
              <th>Status</th>
              <th>Duration</th>
              <th>Size</th>
              <th>URL</th>
            </tr>
          </thead>
          <tbody id="requestsTable">
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2><span class="icon">📊</span> Requests by Domain</h2>
      <div class="chart-container">
        <canvas id="domainChart"></canvas>
      </div>
    </div>

    <div class="card">
      <h2><span class="icon">📈</span> Response Time Trend</h2>
      <div class="chart-container">
        <canvas id="trendChart"></canvas>
      </div>
    </div>

    <div class="card">
      <h2><span class="icon">⚙️</span> Active Rules</h2>
      <div id="rulesList"></div>
    </div>

    <div class="card">
      <h2><span class="icon">✅</span> Active Assertions</h2>
      <div id="assertionsList"></div>
    </div>
  </div>

  <script>
    let domainChart = null;
    let trendChart = null;

    const domainColors = [
      '#60a5fa', '#a78bfa', '#f472b6', '#fb923c', '#34d399',
      '#f87171', '#facc15', '#2dd4bf', '#c084fc', '#fb7185',
      '#22d3ee', '#4ade80', '#e879f9', '#fbbf24', '#818cf8'
    ];

    function getStatusClass(code) {
      if (!code) return 'error';
      if (code >= 200 && code < 300) return 'ok';
      if (code >= 300 && code < 400) return 'redirect';
      return 'error';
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
      if (ms < 1000) return ms + 'ms';
      return (ms / 1000).toFixed(2) + 's';
    }

    function updateDashboard() {
      fetch('/api/data')
        .then(r => r.json())
        .then(data => {
          document.getElementById('lastUpdate').textContent = new Date().toLocaleTimeString();
          
          document.getElementById('totalRequests').textContent = data.stats.totalRequests.toLocaleString();
          document.getElementById('totalTraffic').textContent = formatBytes(data.stats.totalTraffic);
          document.getElementById('avgDuration').textContent = formatDuration(data.stats.avgDuration);
          document.getElementById('activeRules').textContent = data.rules ? data.rules.length : 0;
          document.getElementById('assertions').textContent = data.assertions ? data.assertions.length : 0;

          const tbody = document.getElementById('requestsTable');
          tbody.innerHTML = '';
          for (const req of data.requests) {
            const tr = document.createElement('tr');
            const time = new Date(req.timestamp).toLocaleTimeString();
            const size = req.request_size + req.response_size;
            tr.innerHTML = \`
              <td>\${time}</td>
              <td><span class="method \${req.method}">\${req.method}</span></td>
              <td><span class="status \${getStatusClass(req.status_code)}">\${req.status_code || '-'}</span></td>
              <td class="duration">\${formatDuration(req.duration)}</td>
              <td>\${formatBytes(size)}</td>
              <td class="url-cell" title="\${req.url}">\${req.url}</td>
            \`;
            tbody.appendChild(tr);
          }

          updateDomainChart(data.domainStats);
          updateTrendChart(data.trendData);
          updateRulesList(data.rules);
          updateAssertionsList(data.assertions);
        })
        .catch(err => {
          console.error('Failed to fetch data:', err);
        });
    }

    function updateDomainChart(domainStats) {
      const ctx = document.getElementById('domainChart').getContext('2d');
      
      if (domainChart) {
        domainChart.destroy();
      }

      const labels = domainStats.map(d => d.domain);
      const data = domainStats.map(d => d.count);
      const colors = labels.map((_, i) => domainColors[i % domainColors.length]);

      domainChart = new Chart(ctx, {
        type: 'pie',
        data: {
          labels,
          datasets: [{
            data,
            backgroundColor: colors,
            borderWidth: 2,
            borderColor: '#1e293b'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'right',
              labels: {
                color: '#e2e8f0',
                padding: 10,
                font: { size: 11 }
              }
            }
          }
        }
      });
    }

    function updateTrendChart(trendData) {
      const ctx = document.getElementById('trendChart').getContext('2d');
      
      if (trendChart) {
        trendChart.destroy();
      }

      const sorted = [...trendData].reverse();
      const labels = sorted.map(d => {
        const time = new Date(d.bucket * 5000);
        return time.toLocaleTimeString();
      });
      const avgDurations = sorted.map(d => Math.round(d.avg_duration));
      const counts = sorted.map(d => d.count);

      trendChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: 'Avg Duration (ms)',
              data: avgDurations,
              borderColor: '#60a5fa',
              backgroundColor: 'rgba(96, 165, 250, 0.1)',
              fill: true,
              tension: 0.4,
              yAxisID: 'y'
            },
            {
              label: 'Request Count',
              data: counts,
              borderColor: '#34d399',
              backgroundColor: 'rgba(52, 211, 153, 0.1)',
              fill: true,
              tension: 0.4,
              yAxisID: 'y1'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: 'index',
            intersect: false
          },
          scales: {
            x: {
              grid: { color: '#334155' },
              ticks: { color: '#94a3b8', maxTicksLimit: 8 }
            },
            y: {
              type: 'linear',
              display: true,
              position: 'left',
              grid: { color: '#334155' },
              ticks: { color: '#60a5fa' },
              title: {
                display: true,
                text: 'Duration (ms)',
                color: '#60a5fa'
              }
            },
            y1: {
              type: 'linear',
              display: true,
              position: 'right',
              grid: { drawOnChartArea: false },
              ticks: { color: '#34d399' },
              title: {
                display: true,
                text: 'Count',
                color: '#34d399'
              }
            }
          },
          plugins: {
            legend: {
              labels: {
                color: '#e2e8f0'
              }
            }
          }
        }
      });
    }

    function updateRulesList(rules) {
      const container = document.getElementById('rulesList');
      if (!rules || rules.length === 0) {
        container.innerHTML = '<div style="color: #64748b; text-align: center; padding: 20px;">No active rules</div>';
        return;
      }

      container.innerHTML = rules.map(rule => {
        const action = rule.action || rule.type || 'unknown';
        const pattern = rule.pattern ? (Array.isArray(rule.pattern) ? rule.pattern.join(', ') : rule.pattern) :
                        rule.domain ? (Array.isArray(rule.domain) ? rule.domain.join(', ') : rule.domain) : 'all';
        return \`
          <div class="rule-item">
            <div>
              <span class="rule-action \${action}">\${action.toUpperCase()}</span>
              <span class="rule-name">\${rule.name || 'Unnamed Rule'}</span>
            </div>
            <div class="rule-pattern">\${pattern}</div>
          </div>
        \`;
      }).join('');
    }

    function updateAssertionsList(assertions) {
      const container = document.getElementById('assertionsList');
      if (!assertions || assertions.length === 0) {
        container.innerHTML = '<div style="color: #64748b; text-align: center; padding: 20px;">No active assertions</div>';
        return;
      }

      container.innerHTML = assertions.map(a => {
        const conditions = [];
        if (a.status_code !== null) conditions.push('status=' + a.status_code);
        if (a.body_contains) conditions.push('body~"' + a.body_contains + '"');
        if (a.max_duration !== null) conditions.push('duration<' + a.max_duration + 'ms');
        return \`
          <div class="assertion-item">
            <div class="assertion-pattern">\${a.pattern}</div>
            <div class="assertion-conditions">\${conditions.join(' • ')}</div>
          </div>
        \`;
      }).join('');
    }

    updateDashboard();
    setInterval(updateDashboard, 5000);
  </script>
</body>
</html>`;

    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
  }

  serveApiData(res) {
    const requests = this.db.getRecentRequests(100);
    const stats = this.db.getStats();
    const domainStats = this.db.getDomainStats();
    const trendData = this.db.getResponseTimeTrend(300);
    const assertions = this.db.getAssertions(true);

    let rules = null;
    if (this.rulesPath && fs.existsSync(this.rulesPath)) {
      try {
        const yaml = require('js-yaml');
        const content = fs.readFileSync(this.rulesPath, 'utf8');
        const data = yaml.load(content) || {};
        rules = data.rules || [];
      } catch (e) {
        rules = [];
      }
    }

    const result = {
      requests,
      stats,
      domainStats,
      trendData,
      assertions,
      rules
    };

    res.writeHead(200, { 
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify(result));
  }

  serveRulesData(res) {
    let rules = [];
    if (this.rulesPath && fs.existsSync(this.rulesPath)) {
      try {
        const yaml = require('js-yaml');
        const content = fs.readFileSync(this.rulesPath, 'utf8');
        const data = yaml.load(content) || {};
        rules = data.rules || [];
      } catch (e) {}
    }

    res.writeHead(200, { 
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify({ rules }));
  }
}

module.exports = DashboardServer;
