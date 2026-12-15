// Gera certificado HTTPS autoassinado para desenvolvimento em rede local.
// Necessário para o celular liberar o microfone (getUserMedia exige HTTPS).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import selfsigned from 'selfsigned';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'certs');
const keyPath = join(dir, 'dev-key.pem');
const certPath = join(dir, 'dev-cert.pem');
const ipsPath = join(dir, 'ips.txt');

const ips = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address)
  .sort();

const currentIps = ips.join(',');
if (
  existsSync(keyPath) &&
  existsSync(certPath) &&
  existsSync(ipsPath) &&
  readFileSync(ipsPath, 'utf8') === currentIps
) {
  console.log(`[certs] Certificado HTTPS já existe (${currentIps || 'localhost'}).`);
  process.exit(0);
}

const altNames = [
  { type: 2, value: 'localhost' },
  { type: 7, ip: '127.0.0.1' },
  ...ips.map((ip) => ({ type: 7, ip })),
];

const pems = await selfsigned.generate([{ name: 'commonName', value: 'spotke-dev' }], {
  days: 825,
  keySize: 2048,
  algorithm: 'sha256',
  extensions: [
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames },
  ],
});

mkdirSync(dir, { recursive: true });
writeFileSync(keyPath, pems.private);
writeFileSync(certPath, pems.cert);
writeFileSync(ipsPath, currentIps);
console.log(`[certs] Certificado gerado para localhost, ${currentIps}.`);
