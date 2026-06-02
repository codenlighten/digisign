// Deterministic JSON canonicalization + hashing.
//
// Two different documents that are semantically identical (key order, whitespace)
// MUST produce the same hash, or signatures won't survive a round-trip through a
// database or a JSON re-serialization. We use RFC-8785-style canonicalization
// (recursively sorted keys, no insignificant whitespace) and hash with the
// framework's own sha256 so anchor hashes line up with bsv.Anchor.verifyAnchorHash.
import bsv from '@smartledger/bsv';

/** RFC-8785-ish canonical JSON: object keys sorted recursively, arrays preserved. */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** sha256 hex of arbitrary bytes (matches bsv.Anchor.verifyAnchorHash). */
export function sha256Hex(data: string | Buffer | Uint8Array): string {
  return (bsv as any).Anchor.sha256Hex(data);
}

/** sha256 hex of the canonical form of an object. */
export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalize(value));
}
