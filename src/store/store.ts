// Minimal persistent datastore (JSON file, atomic rename writes).
//
// This is deliberately swappable: the interface is what matters. In production
// back this with Postgres/Dynamo — the funding UTXO row in particular wants a
// real row lock / conditional write so two anchor workers can't spend the same
// output. For dev and single-process operation the in-process mutex in
// FundingWallet plus atomic file writes here are sufficient.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface UtxoRef {
  txId: string;
  outputIndex: number;
  satoshis: number;
  script: string; // hex/asm locking script
  address: string;
  /** true until the funding chain's first spend has been confirmed by a miner. */
  unconfirmed: boolean;
}

export interface AnchorRecord {
  credentialId: string;
  cardCert: string;
  anchorTxid: string;
  anchorHash: string; // sha256 that was anchored
  issuerDid: string;
  createdAt: string;
  compositeImagePath?: string;
  status: 'active' | 'revoked';
  revocation?: { reason: string; at: string };
}

interface DbShape {
  fundingUtxo: UtxoRef | null;
  records: AnchorRecord[];
}

export class Store {
  private file: string;
  private db: DbShape = { fundingUtxo: null, records: [] };

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'digisign.json');
  }

  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      this.db = JSON.parse(raw);
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e;
      await this.flush(); // initialize empty file
    }
  }

  private async flush(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.db, null, 2));
    await fs.rename(tmp, this.file);
  }

  getFundingUtxo(): UtxoRef | null {
    return this.db.fundingUtxo;
  }

  async setFundingUtxo(utxo: UtxoRef | null): Promise<void> {
    this.db.fundingUtxo = utxo;
    await this.flush();
  }

  async addRecord(rec: AnchorRecord): Promise<void> {
    this.db.records.push(rec);
    await this.flush();
  }

  getRecord(credentialId: string): AnchorRecord | undefined {
    return this.db.records.find((r) => r.credentialId === credentialId);
  }

  async revoke(credentialId: string, reason: string, at: string): Promise<boolean> {
    const rec = this.getRecord(credentialId);
    if (!rec) return false;
    rec.status = 'revoked';
    rec.revocation = { reason, at };
    await this.flush();
    return true;
  }

  listRecords(): AnchorRecord[] {
    return [...this.db.records];
  }
}
