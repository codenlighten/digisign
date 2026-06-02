// Identity layer. A signer (athlete/artist) and the platform (VerifiedGrades)
// each have a keypair whose DID is `did:smartledger:<compressed-pubkey-hex>`.
//
// Because the DID embeds the public key, anyone can derive the verifying address
// from the DID alone — no external registry lookup needed to CHECK a signature.
// A registry is still needed to bind a DID to a real-world identity (that this key
// really is Wayne Gretzky), which is exactly what VerifiedGrades' attestation /
// DID:web layer provides.
import bsv from '@smartledger/bsv';

export interface Identity {
  did: string;
  address: string;
  publicKeyHex: string;
  /** Present only for keys we hold locally; absent for remote/wallet-held signers. */
  privateKey?: any;
}

/** An identity whose private key we hold locally (can sign). */
export type HeldIdentity = Identity & { privateKey: any };

/** Build an Identity from a private key we control (platform funding key, dev signer). */
export function identityFromPrivateKey(priv: any): HeldIdentity {
  const pub = priv.toPublicKey();
  return {
    did: (bsv as any).createDID(pub),
    address: priv.toAddress().toString(),
    publicKeyHex: pub.toString(),
    privateKey: priv,
  };
}

/** A fresh random identity (useful for tests/dev signers). */
export function randomIdentity(network?: string): HeldIdentity {
  return identityFromPrivateKey(bsv.PrivateKey.fromRandom(network as any));
}

/** Derive the public key / address from a DID string, with no private material. */
export function identityFromDid(did: string): Omit<Identity, 'privateKey'> {
  const hex = parseDidPublicKeyHex(did);
  const pub = bsv.PublicKey.fromString(hex);
  return { did, publicKeyHex: hex, address: pub.toAddress().toString() };
}

export function parseDidPublicKeyHex(did: string): string {
  const m = /^did:smartledger:([0-9a-fA-F]{66,130})$/.exec(did.trim());
  if (!m) throw new Error(`Unsupported DID format: ${did}`);
  return m[1]!;
}

/** Address that a DID's signatures must recover to (used for BSM verification). */
export function addressForDid(did: string): string {
  return identityFromDid(did).address;
}
