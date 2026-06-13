const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const micromatch = require('micromatch');
const chokidar = require('chokidar');

class RuleEngine {
  constructor(rulesPath) {
    this.rulesPath = rulesPath;
    this.rules = [];
    this.watcher = null;
    this.load();
    this.watch();
  }

  load() {
    try {
      if (!fs.existsSync(this.rulesPath)) {
        console.log(`[Rules] Rules file not found: ${this.rulesPath}, starting with empty rules`);
        this.rules = [];
        return;
      }
      const content = fs.readFileSync(this.rulesPath, 'utf8');
      const data = yaml.load(content) || {};
      this.rules = data.rules || [];
      console.log(`[Rules] Loaded ${this.rules.length} rules from ${this.rulesPath}`);
    } catch (err) {
      console.error(`[Rules] Failed to load rules: ${err.message}`);
      this.rules = [];
    }
  }

  watch() {
    if (this.watcher) {
      this.watcher.close();
    }
    this.watcher = chokidar.watch(this.rulesPath, {
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 500,
        pollInterval: 100
      }
    });

    this.watcher.on('change', () => {
      console.log('[Rules] Rules file changed, reloading...');
      this.load();
    });

    this.watcher.on('error', (err) => {
      console.error(`[Rules] Watcher error: ${err.message}`);
    });
  }

  match(url, method = 'GET') {
    for (const rule of this.rules) {
      if (this.matchRule(rule, url, method)) {
        return rule;
      }
    }
    return null;
  }

  matchRule(rule, url, method) {
    if (rule.method && rule.method.toUpperCase() !== method.toUpperCase()) {
      return false;
    }
    if (rule.pattern) {
      if (Array.isArray(rule.pattern)) {
        return rule.pattern.some(p => micromatch.isMatch(url, p));
      }
      return micromatch.isMatch(url, rule.pattern);
    }
    if (rule.domain) {
      try {
        const hostname = new URL(url).hostname;
        if (Array.isArray(rule.domain)) {
          return rule.domain.some(d => micromatch.isMatch(hostname, d));
        }
        return micromatch.isMatch(hostname, rule.domain);
      } catch {
        return false;
      }
    }
    return false;
  }

  close() {
    if (this.watcher) {
      this.watcher.close();
    }
  }
}

module.exports = RuleEngine;
