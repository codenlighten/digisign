// Anchor a hash on-chain via an OP_RETURN, funded by the platform wallet.
//
// We anchor the canonical hash of the credential (which itself commits to both
// image hashes and the autograph signature). One small OP_RETURN tx gives the
// autograph an immutable, miner-timestamped existence proof that anyone can verify
// with bsv.Anchor.verifyAnchorHash against the credential.
import bsv from '@smartledger/bsv';
import type { FundingWallet } from './funding.js';

export interface AnchorOutcome {
  txid: string;
  fee: number;
  anchorHash: string;
  opReturn: string;
}

export async function anchorHash(
  funding: FundingWallet,
  params: { hash: string; issuerDid: string; issuedAt: string; kind?: string },
): Promise<AnchorOutcome> {
  const payload = (bsv as any).Anchor.buildAnchorPayload({
    kind: params.kind ?? 'VC_ANCHOR_SHA256',
    hash: params.hash,
    issuerDid: params.issuerDid,
    issuedAt: params.issuedAt,
  });
  // payload.json is already the canonical OP_RETURN string the parser expects.
  const opReturn: string = payload.json;
  const { txid, fee } = await funding.anchorData(opReturn);
  return { txid, fee, anchorHash: params.hash, opReturn };
}

/** Confirm an anchor's OP_RETURN payload commits to the given canonical bytes. */
export function verifyAnchor(opReturn: string, originalCanonical: string): boolean {
  const parsed = (bsv as any).Anchor.parseAnchorPayload(opReturn);
  if (!parsed.valid || !parsed.hash) return false;
  return (bsv as any).Anchor.verifyAnchorHash(originalCanonical, parsed.hash);
}
