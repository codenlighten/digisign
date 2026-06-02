// Probe GDAF credential lifecycle + Anchor payload shapes before building modules.
import bsv from '@smartledger/bsv';

const issuer = bsv.PrivateKey.fromRandom();
const subject = bsv.PrivateKey.fromRandom();

console.log('=== createDID (top-level) ===');
const issuerDid = (bsv as any).createDID(issuer.toPublicKey());
const subjectDid = (bsv as any).createDID(subject.toPublicKey());
console.log('issuerDid :', issuerDid);
console.log('subjectDid:', subjectDid);

console.log('\n=== GDAF instance ===');
const g = new (bsv as any).GDAF();
console.log('getInfo:', JSON.stringify(g.getInfo?.() ?? 'n/a'));

console.log('\n=== createTemplate / addSchema / signCredential / verifyCredential ===');
let cred: any;
try {
  // Build a custom credential object (W3C VC shape) and sign it.
  const template = g.createTemplate ? g.createTemplate('VerifiableCredential') : {};
  console.log('template keys:', Object.keys(template || {}).join(', ') || '(empty)');
  const draft = {
    '@context': ['https://www.w3.org/2018/credentials/v1'],
    type: ['VerifiableCredential', 'AutographCredential'],
    issuer: issuerDid,
    issuanceDate: '2026-06-01T00:00:00Z',
    credentialSubject: {
      id: subjectDid,
      cardCert: 'VG-CERT-000123',
      autographImageHash: bsv.Anchor.sha256Hex('fake-image-bytes'),
    },
  };
  cred = g.signCredential(draft, issuer);
  console.log('signed credential keys:', Object.keys(cred).join(', '));
  console.log('proof:', JSON.stringify(cred.proof).slice(0, 200));
  const v = g.verifyCredential(cred);
  console.log('verifyCredential:', JSON.stringify(v).slice(0, 200));
  // tamper
  const bad = JSON.parse(JSON.stringify(cred));
  bad.credentialSubject.cardCert = 'VG-CERT-999999';
  console.log('verify tampered:', JSON.stringify(g.verifyCredential(bad)).slice(0, 120));
} catch (e: any) {
  console.log('GDAF credential path error:', e.message);
}

console.log('\n=== Anchor.buildAnchorPayload + parse + verifyAnchorHash ===');
const imgHash = bsv.Anchor.sha256Hex(Buffer.from('final-card-image-bytes'));
const payload = bsv.Anchor.buildAnchorPayload({
  kind: 'VC_ANCHOR_SHA256',
  hash: imgHash,
  issuerDid,
  issuedAt: '2026-06-01T00:00:00Z',
});
console.log('anchor payload JSON:', JSON.stringify(payload));
const opReturnStr = JSON.stringify(payload.json);
const parsed = bsv.Anchor.parseAnchorPayload(opReturnStr);
console.log('parsed:', JSON.stringify(parsed));
console.log('verifyAnchorHash:', bsv.Anchor.verifyAnchorHash(Buffer.from('final-card-image-bytes'), imgHash));

console.log('\n=== Transaction build + addData + (unsigned) serialize shape ===');
const fundingKey = bsv.PrivateKey.fromRandom();
const fundAddr = fundingKey.toAddress();
const utxo = new bsv.Transaction.UnspentOutput({
  txId: '0'.repeat(64),
  outputIndex: 0,
  address: fundAddr.toString(),
  script: bsv.Script.buildPublicKeyHashOut(fundAddr).toString(),
  satoshis: 100000,
});
const tx = new bsv.Transaction()
  .from(utxo)
  .addData(opReturnStr)
  .change(fundAddr)
  .feePerKb(50)
  .sign(fundingKey);
console.log('txid:', tx.id);
console.log('outputs:', tx.outputs.map((o: any, i: number) => `#${i} ${o.satoshis}sat script=${o.script.toString().slice(0, 24)}`).join(' | '));
console.log('fee:', tx.getFee());
const change = tx.getChangeOutput();
console.log('changeOutput:', change ? `${change.satoshis}sat` : 'none');
console.log('serialized len:', tx.serialize().length);
