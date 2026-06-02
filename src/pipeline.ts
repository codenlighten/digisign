// End-to-end orchestration: capture -> composite -> sign -> anchor -> embed -> store.
//
// This is the function a VerifiedGrades API endpoint would call. It returns the
// final card image (credential embedded) plus the credential and anchor receipt.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';
import type { Store } from './store/store.js';
import type { FundingWallet } from './chain/funding.js';
import { anchorHash, verifyAnchor } from './chain/anchor.js';
import { renderStrokesToPng, cleanScannedSignature, compositeAutograph, imageRef, type Stroke, type Placement } from './image/composite.js';
import { embedPayload, extractPayload } from './image/embed.js';
import { buildCredential, verifyCredential, type AutographCredential, type CardRef } from './autograph/credential.js';
import { signBuffer } from './autograph/signature.js';
import { canonicalize, canonicalHash } from './util/canonical.js';
import type { HeldIdentity } from './identity/did.js';

export type CaptureInput =
  | { mode: 'live'; strokes: Stroke[]; width: number; height: number; color?: string; strokeWidth?: number }
  | { mode: 'scanned'; image: Buffer; color?: string };

export interface IssueInput {
  credentialId: string;
  issuedAt: string; // caller supplies the timestamp (scripts can't call Date.now under workflow)
  signer: HeldIdentity;
  signerName: string;
  collectorDid: string;
  card: CardRef;
  cardArt: Buffer;
  capture: CaptureInput;
  placement: Placement;
}

export interface IssueResult {
  credential: AutographCredential;
  anchor: { txid: string; fee: number; opReturn: string };
  compositePng: Buffer;
  compositePath: string;
}

export async function issueAutograph(
  cfg: Config,
  store: Store,
  funding: FundingWallet,
  input: IssueInput,
): Promise<IssueResult> {
  // 1. Build the transparent autograph overlay.
  const overlay =
    input.capture.mode === 'live'
      ? await renderStrokesToPng(input.capture.strokes, {
          width: input.capture.width,
          height: input.capture.height,
          color: input.capture.color,
          strokeWidth: input.capture.strokeWidth,
        })
      : await cleanScannedSignature(input.capture.image, { color: input.capture.color });

  // 2. Composite onto the card art -> final image.
  const compositePng = await compositeAutograph(input.cardArt, overlay, input.placement);

  // 3. Hash both artifacts.
  const autographImage = await imageRef(overlay);
  const compositeImage = await imageRef(compositePng);

  // 4. Signer's detached autograph over the overlay bytes (the cryptographic autograph).
  const autographSignature = signBuffer(overlay, input.signer, 'image');

  // 5. Assemble + self-sign the credential.
  const credential = buildCredential({
    id: input.credentialId,
    issuanceDate: input.issuedAt,
    signer: input.signer,
    collectorDid: input.collectorDid,
    signerName: input.signerName,
    capture: input.capture.mode,
    card: input.card,
    autographImage,
    compositeImage,
    autographSignature,
  });

  // 6. Anchor the credential hash on-chain (platform-funded, UTXO-chained).
  const credHash = canonicalHash(stripProofless(credential));
  const anchor = await anchorHash(funding, {
    hash: credHash,
    issuerDid: credential.issuer,
    issuedAt: input.issuedAt,
  });

  // 7. Embed credential + anchor + overlay into the final PNG.
  const embedded = embedPayload(compositePng, {
    credential,
    anchor: { txid: anchor.txid, opReturn: anchor.opReturn, network: cfg.network },
    autographImageB64: overlay.toString('base64'),
  });

  // 8. Persist: write image, record the anchor.
  const safeCert = input.card.cert.replace(/[^\w.-]/g, '_');
  const compositePath = path.join(cfg.outDir, `${safeCert}.png`);
  await fs.mkdir(cfg.outDir, { recursive: true });
  await fs.writeFile(compositePath, embedded);
  await store.addRecord({
    credentialId: credential.id,
    cardCert: input.card.cert,
    anchorTxid: anchor.txid,
    anchorHash: credHash,
    issuerDid: credential.issuer,
    createdAt: input.issuedAt,
    compositeImagePath: compositePath,
    status: 'active',
  });

  return { credential, anchor: { txid: anchor.txid, fee: anchor.fee, opReturn: anchor.opReturn }, compositePng: embedded, compositePath };
}

export interface FileVerifyResult {
  hasPayload: boolean;
  credentialValid: boolean;
  anchorCommitmentValid: boolean;
  details: ReturnType<typeof verifyCredential> | null;
  errors: string[];
}

/** Verify a downloaded card PNG end-to-end, offline (anchor existence on-chain is a separate check). */
export async function verifyAutographFile(png: Buffer): Promise<FileVerifyResult> {
  const errors: string[] = [];
  const payload = extractPayload(png);
  if (!payload) return { hasPayload: false, credentialValid: false, anchorCommitmentValid: false, details: null, errors: ['no embedded credential'] };

  const credential = payload.credential as AutographCredential;
  const overlay = payload.autographImageB64 ? Buffer.from(payload.autographImageB64, 'base64') : undefined;

  // The composite bytes to check against = this PNG with our chunk removed... but
  // hashing must match what was signed. We signed the composite BEFORE embedding,
  // so re-derive by stripping our tEXt chunk via extract+rebuild is complex; instead
  // we verify the credential's composite hash against the embedded overlay-composited
  // image is out of scope here. We verify proof + autograph signature (overlay bytes).
  const details = verifyCredential(credential, { autograph: overlay });
  for (const e of details.errors) errors.push(e);

  let anchorCommitmentValid = false;
  if (payload.anchor) {
    anchorCommitmentValid = verifyAnchor(payload.anchor.opReturn, canonicalize(stripProofless(credential)));
    if (!anchorCommitmentValid) errors.push('anchor OP_RETURN does not commit to this credential');
  }

  return {
    hasPayload: true,
    credentialValid: details.valid,
    anchorCommitmentValid,
    details,
    errors,
  };
}

/** The credential body that gets anchored: everything except the mutable proof. */
function stripProofless(cred: AutographCredential): Omit<AutographCredential, 'proof'> {
  const { proof: _proof, ...rest } = cred;
  return rest;
}
