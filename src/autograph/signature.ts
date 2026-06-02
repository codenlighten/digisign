// The cryptographic autograph itself.
//
// The signer's *graphical* signature (handwritten strokes rendered to a PNG) is
// only cosmetic. What makes it real is a Bitcoin-Signed-Message over the bytes of
// that image: only the holder of the signer's private key could produce it, and it
// breaks if a single pixel of the signed artifact changes.
//
// `Message.sign(buffer, priv)` -> base64 string; `Message.verify(buffer, addr, sig)`
// -> boolean. We sign the raw image buffer so the binding is to the exact artifact.
import bsv from '@smartledger/bsv';
import { addressForDid } from '../identity/did.js';

export interface DetachedSignature {
  /** DID of the key that produced the signature. */
  signerDid: string;
  /** Base64 Bitcoin-Signed-Message signature. */
  signatureValue: string;
  /** What was signed: 'image' (raw bytes) or 'hash' (hex digest string). */
  over: 'image' | 'hash';
  alg: 'BSM-secp256k1';
}

/** BSM-sign an arbitrary buffer (e.g. the rendered autograph PNG) with a held key. */
export function signBuffer(buf: Buffer, signer: { did: string; privateKey: any }, over: DetachedSignature['over'] = 'image'): DetachedSignature {
  const signatureValue = (bsv as any).Message.sign(buf, signer.privateKey);
  return { signerDid: signer.did, signatureValue, over, alg: 'BSM-secp256k1' };
}

/** Verify a detached signature recovers to the address embedded in its DID. */
export function verifyBuffer(buf: Buffer, sig: DetachedSignature): boolean {
  try {
    const address = addressForDid(sig.signerDid);
    return (bsv as any).Message.verify(buf, address, sig.signatureValue) === true;
  } catch {
    return false;
  }
}
