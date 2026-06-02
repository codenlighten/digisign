// Embed the credential + anchor reference inside the PNG itself, as a tEXt chunk.
//
// This is the "travels with the file" leg of provenance: even if the image is
// downloaded and re-shared off-platform, the credential rides along and can be
// re-verified offline. (We still anchor on-chain and store server-side; the three
// legs are redundant on purpose.) No dependency needed — we splice a standard PNG
// tEXt chunk in before IEND and compute its CRC ourselves.
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const KEYWORD = 'digisign';

export interface EmbedPayload {
  credential: unknown;
  anchor?: { txid: string; opReturn: string; network: string };
  /** Base64 of the transparent autograph overlay, so the detached autograph
   *  signature can be re-verified from the file alone, fully offline. */
  autographImageB64?: string;
}

/** Insert (or replace) the digisign tEXt chunk carrying the JSON payload. */
export function embedPayload(png: Buffer, payload: EmbedPayload): Buffer {
  if (!png.subarray(0, 8).equals(PNG_SIG)) throw new Error('not a PNG');
  const json = JSON.stringify(payload);
  const text = Buffer.concat([Buffer.from(KEYWORD, 'latin1'), Buffer.from([0]), Buffer.from(json, 'latin1')]);
  const chunk = makeChunk('tEXt', text);

  const without = stripExisting(png);
  const idx = findChunk(without, 'IEND');
  if (idx < 0) throw new Error('PNG missing IEND');
  return Buffer.concat([without.subarray(0, idx), chunk, without.subarray(idx)]);
}

/** Extract the digisign payload from a PNG, or null if none present. */
export function extractPayload(png: Buffer): EmbedPayload | null {
  let off = 8;
  while (off + 8 <= png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    const dataStart = off + 8;
    if (type === 'tEXt') {
      const data = png.subarray(dataStart, dataStart + len);
      const nul = data.indexOf(0);
      if (nul >= 0 && data.toString('latin1', 0, nul) === KEYWORD) {
        return JSON.parse(data.toString('latin1', nul + 1));
      }
    }
    if (type === 'IEND') break;
    off = dataStart + len + 4; // skip data + CRC
  }
  return null;
}

function stripExisting(png: Buffer): Buffer {
  let off = 8;
  const parts: Buffer[] = [png.subarray(0, 8)];
  while (off + 8 <= png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    const end = off + 8 + len + 4;
    const isOurs = type === 'tEXt' && png.toString('latin1', off + 8, off + 8 + KEYWORD.length) === KEYWORD;
    if (!isOurs) parts.push(png.subarray(off, end));
    if (type === 'IEND') break;
    off = end;
  }
  return Buffer.concat(parts);
}

function findChunk(png: Buffer, type: string): number {
  let off = 8;
  while (off + 8 <= png.length) {
    const len = png.readUInt32BE(off);
    if (png.toString('latin1', off + 4, off + 8) === type) return off;
    off += 8 + len + 4;
  }
  return -1;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
