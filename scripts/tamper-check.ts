// Prove (a) the credential really is embedded in the written file and
// (b) any mutation of the signed body breaks verification.
import { promises as fs } from 'node:fs';
import { verifyAutographFile, extractPayload } from '../src/index.js';
import { embedPayload } from '../src/image/embed.js';

async function main() {
  const buf = await fs.readFile('out/VG-CERT-000123.png');

  const payload = extractPayload(buf);
  console.log('embedded payload present:', !!payload, '| has anchor:', !!payload?.anchor, '| has overlay:', !!payload?.autographImageB64);

  const ok = await verifyAutographFile(buf);
  console.log('original  :', JSON.stringify({ credential: ok.credentialValid, anchor: ok.anchorCommitmentValid, checks: ok.details?.checks }));

  // Mutate the signed credential body, re-embed, re-verify -> must fail.
  const p = extractPayload(buf)!;
  (p.credential as any).credentialSubject.signerName = 'Imposter';
  const tampered = embedPayload(buf, p);
  const ok2 = await verifyAutographFile(tampered);
  console.log('tampered  :', JSON.stringify({ credential: ok2.credentialValid, anchor: ok2.anchorCommitmentValid }));
  console.log('tamper errors:', ok2.errors.join(' | '));
}

main().catch((e) => { console.error(e); process.exit(1); });
