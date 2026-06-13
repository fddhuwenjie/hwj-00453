const { Transform, PassThrough } = require('stream');

class RateLimiter {
  constructor(config = {}) {
    this.domainLimits = new Map();
    this.loadConfig(config);
  }

  loadConfig(config) {
    if (config.domains) {
      for (const [domain, limit] of Object.entries(config.domains)) {
        this.domainLimits.set(domain, {
          bandwidth: limit.bandwidth || null,
          latency: limit.latency || 0,
          loss: limit.loss || 0
        });
      }
    }
  }

  getLimitForDomain(domain) {
    for (const [pattern, limit] of this.domainLimits) {
      if (this.matchDomain(pattern, domain)) {
        return limit;
      }
    }
    return null;
  }

  matchDomain(pattern, domain) {
    if (pattern === domain) return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1);
      return domain === suffix.slice(1) || domain.endsWith(suffix);
    }
    return false;
  }

  shouldDrop(domain) {
    const limit = this.getLimitForDomain(domain);
    if (limit && limit.loss > 0) {
      return Math.random() < limit.loss;
    }
    return false;
  }

  getLatency(domain) {
    const limit = this.getLimitForDomain(domain);
    return limit ? limit.latency : 0;
  }

  createBandwidthStream(domain) {
    const limit = this.getLimitForDomain(domain);
    if (!limit || !limit.bandwidth) {
      return new PassThrough();
    }

    const bytesPerSecond = limit.bandwidth;
    let lastSendTime = Date.now();
    let bucket = bytesPerSecond;

    return new Transform({
      transform(chunk, encoding, callback) {
        const now = Date.now();
        const elapsed = (now - lastSendTime) / 1000;
        lastSendTime = now;

        bucket = Math.min(bucket + elapsed * bytesPerSecond, bytesPerSecond);

        if (chunk.length <= bucket) {
          bucket -= chunk.length;
          callback(null, chunk);
        } else {
          const sendChunk = () => {
            const now = Date.now();
            const elapsed = (now - lastSendTime) / 1000;
            lastSendTime = now;
            bucket = Math.min(bucket + elapsed * bytesPerSecond, bytesPerSecond);

            if (chunk.length <= bucket) {
              bucket -= chunk.length;
              callback(null, chunk);
            } else {
              const toSend = chunk.slice(0, Math.floor(bucket));
              chunk = chunk.slice(Math.floor(bucket));
              bucket = 0;
              this.push(toSend);
              setTimeout(sendChunk.bind(this), 100);
            }
          };
          sendChunk.call(this);
        }
      }
    });
  }

  async applyLatency(domain) {
    const latency = this.getLatency(domain);
    if (latency > 0) {
      await new Promise(resolve => setTimeout(resolve, latency));
    }
  }
}

module.exports = RateLimiter;
