import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';
import { ensureTecDirectories, writeSystemLog } from './paths.ts';

export interface CertStatus {
  certPath: string;
  keyPath: string;
  exists: boolean;
  sans: string[];
  fingerprint: string;
  expiresAt: string;
}

export function getLanIpv4Addresses(): Array<{ interface: string; ip: string }> {
  const interfaces = os.networkInterfaces();
  const list: Array<{ interface: string; ip: string }> = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        list.push({ interface: name, ip: addr.address });
      }
    }
  }
  return list;
}

export function ensureLocalHttpsCertificate(forceRegenerate = false): CertStatus {
  const paths = ensureTecDirectories();
  const certPath = path.join(paths.certs, 'tec_local.crt');
  const keyPath = path.join(paths.certs, 'tec_local.key');
  const metaPath = path.join(paths.certs, 'tec_local_meta.json');

  const lanIps = getLanIpv4Addresses().map((x) => x.ip);
  const desiredIps = Array.from(new Set(['127.0.0.1', ...lanIps])).sort();

  let needsGenerate = forceRegenerate || !fs.existsSync(certPath) || !fs.existsSync(keyPath);
  let meta: { sans?: string[]; fingerprint?: string; expiresAt?: string } = {};

  if (!needsGenerate && fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const savedIps = (meta.sans || []).filter((s) => s.startsWith('IP:')).map((s) => s.slice(3)).sort();
      const missingNewIp = desiredIps.some((ip) => !savedIps.includes(ip));
      const expTime = meta.expiresAt ? new Date(meta.expiresAt).getTime() : 0;
      if (missingNewIp || expTime < Date.now() + 7 * 24 * 60 * 60 * 1000) {
        needsGenerate = true;
      }
    } catch {
      needsGenerate = true;
    }
  } else if (!needsGenerate) {
    needsGenerate = true;
  }

  if (needsGenerate) {
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = String(Math.floor(100000 + Math.random() * 90000000));
    const now = new Date();
    const expires = new Date(now.getTime() + 825 * 24 * 60 * 60 * 1000);
    cert.validity.notBefore = new Date(now.getTime() - 60 * 60 * 1000);
    cert.validity.notAfter = expires;

    const attrs = [
      { name: 'commonName', value: 'TEC Local LAN HTTPS' },
      { name: 'organizationName', value: 'ESTOQUE TEC. MOVIMENTACAO' },
      { name: 'countryName', value: 'BR' },
    ];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);

    const altNames: Array<{ type: number; value?: string; ip?: string }> = [
      { type: 2, value: 'localhost' },
      { type: 2, value: os.hostname() || 'tec-local' },
      ...desiredIps.map((ip) => ({ type: 7, ip })),
    ];

    cert.setExtensions([
      { name: 'basicConstraints', cA: true },
      { name: 'keyUsage', keyCertSign: true, digitalSignature: true, nonRepudiation: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
    ]);

    cert.sign(keys.privateKey, forge.md.sha256.create());

    const certPem = forge.pki.certificateToPem(cert);
    const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
    const derBytes = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
    const fingerprint = forge.md.sha256.create().update(derBytes).digest().toHex().toUpperCase().match(/.{2}/g)?.join(':') || '';

    fs.writeFileSync(certPath, certPem, 'utf8');
    fs.writeFileSync(keyPath, keyPem, 'utf8');
    const sans = ['DNS:localhost', ...desiredIps.map((ip) => `IP:${ip}`)];
    meta = { sans, fingerprint, expiresAt: expires.toISOString() };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
    writeSystemLog('INFO', 'Certificado HTTPS local autoassinado gerado com SANs da rede local', { sans });
  }

  return {
    certPath,
    keyPath,
    exists: fs.existsSync(certPath) && fs.existsSync(keyPath),
    sans: meta.sans || [],
    fingerprint: meta.fingerprint || '',
    expiresAt: meta.expiresAt || '',
  };
}
