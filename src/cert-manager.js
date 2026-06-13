const fs = require('fs');
const path = require('path');
const forge = require('node-forge');

class CertificateManager {
  constructor(certDir) {
    this.certDir = certDir;
    this.caCertPath = path.join(certDir, 'ca.crt');
    this.caKeyPath = path.join(certDir, 'ca.key');
    this.certCache = new Map();
    this.caCert = null;
    this.caKey = null;

    if (!fs.existsSync(certDir)) {
      fs.mkdirSync(certDir, { recursive: true });
    }

    this.loadOrCreateCA();
  }

  loadOrCreateCA() {
    if (fs.existsSync(this.caCertPath) && fs.existsSync(this.caKeyPath)) {
      try {
        this.caCert = forge.pki.certificateFromPem(fs.readFileSync(this.caCertPath, 'utf8'));
        this.caKey = forge.pki.privateKeyFromPem(fs.readFileSync(this.caKeyPath, 'utf8'));
        console.log(`[Cert] Loaded existing CA certificate from ${this.certDir}`);
        return;
      } catch (err) {
        console.error(`[Cert] Failed to load existing CA: ${err.message}, generating new one...`);
      }
    }
    this.generateCA();
  }

  generateCA() {
    console.log('[Cert] Generating new CA certificate...');
    
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 10);
    
    const attrs = [{
      name: 'commonName',
      value: 'HWJ Proxy CA'
    }, {
      name: 'countryName',
      value: 'CN'
    }, {
      shortName: 'ST',
      value: 'Beijing'
    }, {
      name: 'localityName',
      value: 'Beijing'
    }, {
      name: 'organizationName',
      value: 'HWJ Proxy'
    }, {
      shortName: 'OU',
      value: 'Certificate Authority'
    }];
    
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    
    cert.setExtensions([{
      name: 'basicConstraints',
      cA: true,
      critical: true
    }, {
      name: 'keyUsage',
      keyCertSign: true,
      cRLSign: true,
      critical: true
    }, {
      name: 'subjectKeyIdentifier'
    }]);
    
    cert.sign(keys.privateKey, forge.md.sha256.create());
    
    this.caCert = cert;
    this.caKey = keys.privateKey;
    
    fs.writeFileSync(this.caCertPath, forge.pki.certificateToPem(cert));
    fs.writeFileSync(this.caKeyPath, forge.pki.privateKeyToPem(keys.privateKey));
    
    console.log(`[Cert] CA certificate generated:`);
    console.log(`[Cert]   Cert: ${this.caCertPath}`);
    console.log(`[Cert]   Key: ${this.caKeyPath}`);
    console.log(`[Cert] Please trust the CA certificate in your system/browser to use MITM mode.`);
  }

  getCertificateForDomain(domain) {
    if (this.certCache.has(domain)) {
      return this.certCache.get(domain);
    }

    const cached = this.loadFromDisk(domain);
    if (cached) {
      this.certCache.set(domain, cached);
      return cached;
    }

    const cert = this.generateCertificate(domain);
    this.saveToDisk(domain, cert);
    this.certCache.set(domain, cert);
    return cert;
  }

  generateCertificate(domain) {
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();

    cert.publicKey = keys.publicKey;
    cert.serialNumber = Math.floor(Math.random() * 100000000).toString();
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

    const subjectAttrs = [{
      name: 'commonName',
      value: domain
    }];

    const issuerAttrs = this.caCert.subject.attributes;

    cert.setSubject(subjectAttrs);
    cert.setIssuer(issuerAttrs);

    const altNames = [{
      type: 2,
      value: domain
    }];

    if (!domain.startsWith('*.')) {
      altNames.push({
        type: 2,
        value: `*.${domain}`
      });
    }

    cert.setExtensions([{
      name: 'basicConstraints',
      cA: false
    }, {
      name: 'keyUsage',
      digitalSignature: true,
      contentCommitment: false,
      keyEncipherment: true,
      dataEncipherment: false,
      keyAgreement: false,
      keyCertSign: false,
      cRLSign: false,
      encipherOnly: false,
      decipherOnly: false
    }, {
      name: 'extKeyUsage',
      serverAuth: true,
      clientAuth: true
    }, {
      name: 'subjectAltName',
      altNames: altNames
    }, {
      name: 'subjectKeyIdentifier'
    }, {
      name: 'authorityKeyIdentifier',
      keyIdentifier: true,
      authorityCertIssuer: true,
      serialNumber: true
    }]);

    cert.sign(this.caKey, forge.md.sha256.create());

    return {
      key: forge.pki.privateKeyToPem(keys.privateKey),
      cert: forge.pki.certificateToPem(cert),
      ca: [forge.pki.certificateToPem(this.caCert)]
    };
  }

  getCertPath(domain) {
    const safeDomain = domain.replace(/\*/g, '_star_');
    return {
      cert: path.join(this.certDir, `${safeDomain}.crt`),
      key: path.join(this.certDir, `${safeDomain}.key`)
    };
  }

  loadFromDisk(domain) {
    const paths = this.getCertPath(domain);
    if (fs.existsSync(paths.cert) && fs.existsSync(paths.key)) {
      try {
        return {
          key: fs.readFileSync(paths.key, 'utf8'),
          cert: fs.readFileSync(paths.cert, 'utf8'),
          ca: [forge.pki.certificateToPem(this.caCert)]
        };
      } catch {
        return null;
      }
    }
    return null;
  }

  saveToDisk(domain, certData) {
    const paths = this.getCertPath(domain);
    fs.writeFileSync(paths.cert, certData.cert);
    fs.writeFileSync(paths.key, certData.key);
  }

  getCACertPem() {
    return forge.pki.certificateToPem(this.caCert);
  }
}

module.exports = CertificateManager;
