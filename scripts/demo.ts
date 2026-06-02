// End-to-end, offline demo of the digisign autograph pipeline.
//   - generates a synthetic VerifiedGrades card + a stylus signature
//   - issues TWO autographs back-to-back to prove the funding UTXO chains forward
//   - verifies the resulting card files (credential proof + autograph sig + anchor)
import sharp from 'sharp';
import bsv from '@smartledger/bsv';
import {
  loadConfig,
  Store,
  MockBroadcaster,
  FundingWallet,
  identityFromPrivateKey,
  issueAutograph,
  verifyAutographFile,
  type Stroke,
} from '../src/index.js';

async function makeCardArt(player: string, year: number): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0b1f4d"/><stop offset="1" stop-color="#1c3a8a"/></linearGradient></defs>
    <rect width="600" height="840" rx="28" fill="url(#g)"/>
    <rect x="22" y="22" width="556" height="796" rx="18" fill="none" stroke="#d4af37" stroke-width="4"/>
    <text x="300" y="90" font-family="Georgia" font-size="34" fill="#d4af37" text-anchor="middle">VERIFIEDGRADES</text>
    <text x="300" y="470" font-family="Georgia" font-size="46" fill="#ffffff" text-anchor="middle">${player}</text>
    <text x="300" y="520" font-family="Georgia" font-size="26" fill="#cbd5f5" text-anchor="middle">${year}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// A throwaway cursive-ish signature as stroke vectors (what a stylus would emit).
function demoStrokes(): Stroke[] {
  return [
    { points: [ {x:20,y:80},{x:60,y:20},{x:90,y:90},{x:120,y:30},{x:150,y:85},{x:190,y:25} ], width: 6 },
    { points: [ {x:200,y:60},{x:260,y:55},{x:320,y:70},{x:380,y:50} ], width: 5 },
    { points: [ {x:60,y:100},{x:360,y:100} ], width: 3 },
  ];
}

async function main() {
  const now = new Date().toISOString();

  // Platform funding key (in prod: from a vault / DIGISIGN_FUNDING_WIF).
  const fundingKey = bsv.PrivateKey.fromRandom();
  const cfg = loadConfig({ broadcaster: 'mock', dataDir: '.data', outDir: 'out', fundingWif: fundingKey.toWIF() });

  const store = new Store(cfg.dataDir);
  await store.load();
  const broadcaster = new MockBroadcaster();
  const funding = new FundingWallet(cfg, store, broadcaster);

  // Seed the funding chain with a treasury UTXO (offline: a synthetic 1,000,000 sat output).
  await funding.seed({ txId: 'a'.repeat(64), outputIndex: 0, satoshis: 1_000_000, script: '', address: funding.address, unconfirmed: false });
  console.log('funding address:', funding.address);
  console.log('seed balance   :', funding.balance(), 'sats\n');

  // The signer (athlete). In prod this key lives in wallet.smartledger.technology.
  const signer = identityFromPrivateKey(bsv.PrivateKey.fromRandom());
  const collector = identityFromPrivateKey(bsv.PrivateKey.fromRandom());
  console.log('signer DID :', signer.did);
  console.log('collector  :', collector.did, '\n');

  const cardArt = await makeCardArt('W. GRETZKY', 1979);

  for (const [i, cert] of ['VG-CERT-000123', 'VG-CERT-000124'].entries()) {
    const res = await issueAutograph(cfg, store, funding, {
      credentialId: `urn:digisign:${cert}`,
      issuedAt: now,
      signer,
      signerName: 'Wayne Gretzky',
      collectorDid: collector.did,
      card: { cert, player: 'W. Gretzky', set: 'VG Originals', year: 1979, edition: `${i + 1}/50`, gradeAnchorTxid: 'grade-' + cert },
      cardArt,
      capture: { mode: 'live', strokes: demoStrokes(), width: 400, height: 120 },
      placement: { top: 600, left: 120, width: 360, opacity: 0.95 },
    });
    const utxo = store.getFundingUtxo();
    console.log(`[${cert}] anchored tx=${res.anchor.txid.slice(0, 16)}… fee=${res.anchor.fee} sats`);
    console.log(`         next funding UTXO -> ${utxo?.txId.slice(0, 16)}…:${utxo?.outputIndex} (${utxo?.satoshis} sats, unconfirmed=${utxo?.unconfirmed})`);

    // Verify the produced file end-to-end.
    const v = await verifyAutographFile(res.compositePng);
    console.log(`         verify: credential=${v.credentialValid} anchorCommitment=${v.anchorCommitmentValid} checks=${JSON.stringify(v.details?.checks)}`);
    if (v.errors.length) console.log('         notes :', v.errors.join('; '));
    console.log();
  }

  console.log('mock broadcaster saw', broadcaster.seen.length, 'transactions (UTXO chained):');
  broadcaster.seen.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));
  console.log('\nfinal funding balance:', funding.balance(), 'sats');
  console.log('card images written to ./out/');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
