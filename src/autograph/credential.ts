// The AutographCredential — a W3C-shaped Verifiable Credential that binds:
//   - the signer's identity (issuer DID)
//   - the VerifiedGrades card it autographs (cert / grade reference)
//   - the rendered autograph image (hash)
//   - the final composited card image (hash, the thing collectors hold)
//   - the detached BSM autograph over the autograph image
//
// The credential's own integrity is protected by a `proof` whose value is a BSM
// signature over the canonical credential-minus-proof. Verifying it requires only
// the issuer DID (which embeds the pubkey) — no registry call.
import { canonicalize } from '../util/canonical.js';
import { DetachedSignature, verifyBuffer } from './signature.js';
import bsv from '@smartledger/bsv';
import { addressForDid } from '../identity/did.js';

export interface ImageRef {
  mime: string;
  sha256: string;
  width: number;
  height: number;
  bytes: number;
}

export interface CardRef {
  /** VerifiedGrades certificate id, the link into the grading ecosystem. */
  cert: string;
  /** Anchor txid of the grade event, if the card is already graded on-chain. */
  gradeAnchorTxid?: string;
  player?: string;
  set?: string;
  year?: number;
  edition?: string; // e.g. "3/50"
}

export interface AutographCredential {
  '@context': string[];
  type: string[];
  id: string; // urn:digisign:<uuid-ish>
  issuer: string; // signer DID
  issuanceDate: string;
  credentialSubject: {
    id: string; // collector DID, or the card's DID
    card: CardRef;
    signerName: string;
    capture: 'live' | 'scanned';
    autographImage: ImageRef;
    compositeImage: ImageRef;
    /** Detached BSM signature over the autograph image bytes. */
    autographSignature: DetachedSignature;
  };
  proof?: CredentialProof;
}

export interface CredentialProof {
  type: 'BSM-secp256k1';
  created: string;
  verificationMethod: string; // issuer DID
  proofPurpose: 'assertionMethod';
  signatureValue: string; // base64 BSM over canonical credential-minus-proof
}

export interface BuildCredentialInput {
  id: string;
  issuanceDate: string;
  signer: { did: string; privateKey: any };
  collectorDid: string;
  signerName: string;
  capture: 'live' | 'scanned';
  card: CardRef;
  autographImage: ImageRef;
  compositeImage: ImageRef;
  autographSignature: DetachedSignature;
}

/** Assemble and self-sign an AutographCredential. */
export function buildCredential(input: BuildCredentialInput): AutographCredential {
  const cred: AutographCredential = {
    '@context': [
      'https://www.w3.org/2018/credentials/v1',
      'https://verifiedgrades.smartledger.technology/contexts/autograph/v1',
    ],
    type: ['VerifiableCredential', 'AutographCredential'],
    id: input.id,
    issuer: input.signer.did,
    issuanceDate: input.issuanceDate,
    credentialSubject: {
      id: input.collectorDid,
      card: input.card,
      signerName: input.signerName,
      capture: input.capture,
      autographImage: input.autographImage,
      compositeImage: input.compositeImage,
      autographSignature: input.autographSignature,
    },
  };
  cred.proof = signCredentialProof(cred, input.signer.privateKey);
  return cred;
}

function signingPayload(cred: AutographCredential): Buffer {
  const { proof, ...rest } = cred;
  return Buffer.from(canonicalize(rest), 'utf8');
}

export function signCredentialProof(cred: AutographCredential, priv: any): CredentialProof {
  const signatureValue = (bsv as any).Message.sign(signingPayload(cred), priv);
  return {
    type: 'BSM-secp256k1',
    created: cred.issuanceDate,
    verificationMethod: cred.issuer,
    proofPurpose: 'assertionMethod',
    signatureValue,
  };
}

export interface VerifyResult {
  valid: boolean;
  checks: {
    proof: boolean;
    autographSignature: boolean;
    autographImageMatches: boolean;
    compositeImageMatches: boolean;
  };
  errors: string[];
}

/**
 * Verify a credential in full. `images` lets the caller supply the actual bytes so
 * we can confirm the hashes in the credential match real artifacts (not just that
 * the credential is internally consistent).
 */
export function verifyCredential(
  cred: AutographCredential,
  images?: { autograph?: Buffer; composite?: Buffer },
): VerifyResult {
  const errors: string[] = [];
  const checks = { proof: false, autographSignature: false, autographImageMatches: true, compositeImageMatches: true };

  // 1. Credential proof recovers to issuer DID.
  if (!cred.proof) {
    errors.push('missing credential proof');
  } else {
    try {
      const addr = addressForDid(cred.issuer);
      checks.proof = (bsv as any).Message.verify(signingPayload(cred), addr, cred.proof.signatureValue) === true;
      if (!checks.proof) errors.push('credential proof does not verify against issuer DID');
      if (cred.proof.verificationMethod !== cred.issuer) errors.push('proof.verificationMethod != issuer');
    } catch (e: any) {
      errors.push(`proof verification error: ${e.message}`);
    }
  }

  // 2. Detached autograph signature (over the autograph image bytes) if bytes provided.
  const sig = cred.credentialSubject.autographSignature;
  if (images?.autograph) {
    checks.autographSignature = verifyBuffer(images.autograph, sig);
    if (!checks.autographSignature) errors.push('autograph signature does not verify against autograph image');
  } else {
    // Can't check bytes; trust nothing — mark unverified but not failed-by-absence.
    checks.autographSignature = false;
    errors.push('autograph image bytes not supplied; detached signature unverified');
  }

  // 3. Image hash bindings.
  if (images?.autograph) {
    const h = (bsv as any).Anchor.sha256Hex(images.autograph);
    checks.autographImageMatches = h === cred.credentialSubject.autographImage.sha256;
    if (!checks.autographImageMatches) errors.push('autograph image hash mismatch');
  }
  if (images?.composite) {
    const h = (bsv as any).Anchor.sha256Hex(images.composite);
    checks.compositeImageMatches = h === cred.credentialSubject.compositeImage.sha256;
    if (!checks.compositeImageMatches) errors.push('composite image hash mismatch');
  }

  const valid = checks.proof && checks.autographImageMatches && checks.compositeImageMatches &&
    (images?.autograph ? checks.autographSignature : true);
  return { valid, checks, errors };
}
