const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const micromatch = require('micromatch');
const chokidar = require('chokidar');

class RuleEngine {
  constructor(rulesPath) {
    this.rulesPath = rulesPath;
    this.rules = [];
    this.rateLimit = {};
    this.watcher = null;
    this.onChangeCallbacks = [];
    this.load();
    this.watch();
  }

  load() {
    try {
      if (!fs.existsSync(this.rulesPath)) {
        console.log(`[Rules] Rules file not found: ${this.rulesPath}, starting with empty rules`);
        this.rules = [];
        this.rateLimit = {};
        return;
      }
      const content = fs.readFileSync(this.rulesPath, 'utf8');
      const data = yaml.load(content) || {};
      this.rules = data.rules || [];
      this.rateLimit = data.rate_limit || {};
      console.log(`[Rules] Loaded ${this.rules.length} rules from ${this.rulesPath}`);
      if (this.rateLimit && Object.keys(this.rateLimit).length > 0) {
        console.log(`[Rules] Loaded rate_limit config for ${Object.keys(this.rateLimit.domains || {}).length} domains`);
      }
      this.onChangeCallbacks.forEach(cb => {
        try { cb(this.rules, this.rateLimit); } catch (e) {}
      });
    } catch (err) {
      console.error(`[Rules] Failed to load rules: ${err.message}`);
      this.rules = [];
      this.rateLimit = {};
    }
  }

  onChange(callback) {
    this.onChangeCallbacks.push(callback);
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

  matchByDomain(hostname, method = 'GET') {
    for (const rule of this.rules) {
      if (rule.method && rule.method.toUpperCase() !== method.toUpperCase()) {
        continue;
      }
      if (rule.domain) {
        if (Array.isArray(rule.domain)) {
          if (rule.domain.some(d => micromatch.isMatch(hostname, d))) {
            return rule;
          }
        } else {
          if (micromatch.isMatch(hostname, rule.domain)) {
            return rule;
          }
        }
      }
    }
    return null;
  }

  matchRule(rule, url, method) {
    if (rule.method && rule.method.toUpperCase() !== method.toUpperCase()) {
      return false;
    }
    if (rule.pattern) {
      const patterns = Array.isArray(rule.pattern) ? rule.pattern : [rule.pattern];
      if (patterns.some(p => micromatch.isMatch(url, p))) {
        return true;
      }
    }
    if (rule.domain) {
      let hostname;
      try {
        hostname = new URL(url).hostname;
      } catch {
        hostname = url.split('/')[0].split(':')[0];
      }
      const domains = Array.isArray(rule.domain) ? rule.domain : [rule.domain];
      if (domains.some(d => micromatch.isMatch(hostname, d))) {
        return true;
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
