// Platform funding wallet with UTXO chaining.
//
// The platform pays for every anchor transaction from a single funding key. To
// anchor many autographs back-to-back without waiting for confirmations, we SPEND
// the change of the previous anchor tx as the input of the next one — a "UTXO
// chain". After each successful broadcast we persist the new change output as the
// current funding UTXO, so a crash/restart resumes from exactly the right output.
//
// Two correctness rules this enforces:
//   1. Serialize all spends through a mutex. Two txs that spend the same UTXO
//      collide; one gets rejected and the chain forks. Never chain concurrently.
//   2. Only advance the stored UTXO AFTER a successful broadcast. If broadcast
//      throws, the stored UTXO is untouched and the next attempt retries cleanly.
import bsv from '@smartledger/bsv';
import type { Config } from '../config.js';
import type { Broadcaster } from './broadcaster.js';
import type { Store, UtxoRef } from '../store/store.js';

export interface AnchorBroadcast {
  txid: string;
  fee: number;
  /** The new funding UTXO this anchor produced (already persisted), or null if exhausted. */
  newUtxo: UtxoRef | null;
}

export class FundingWallet {
  private privateKey: any;
  readonly address: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private cfg: Config, private store: Store, private broadcaster: Broadcaster) {
    if (!cfg.fundingWif) throw new Error('DIGISIGN_FUNDING_WIF not set');
    this.privateKey = bsv.PrivateKey.fromWIF(cfg.fundingWif);
    this.address = this.privateKey.toAddress().toString();
  }

  /** Run a critical section with exclusive access to the funding UTXO. */
  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    // Keep the chain alive regardless of success/failure, but don't leak rejections.
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Seed the funding chain with an explicit UTXO (e.g. from your faucet/treasury tx). */
  async seed(utxo: UtxoRef): Promise<void> {
    const script = utxo.script || bsv.Script.buildPublicKeyHashOut(this.privateKey.toAddress()).toString();
    await this.store.setFundingUtxo({ ...utxo, script, address: this.address });
  }

  /** Seed by fetching the largest unspent output for the funding address. */
  async seedFromNetwork(): Promise<UtxoRef> {
    if (!this.broadcaster.fetchUtxos) throw new Error('broadcaster cannot fetch UTXOs');
    const utxos = await this.broadcaster.fetchUtxos(this.address);
    if (!utxos.length) throw new Error(`no UTXOs for funding address ${this.address}`);
    const best = utxos.sort((a, b) => b.satoshis - a.satoshis)[0]!;
    await this.seed(best);
    return this.store.getFundingUtxo()!;
  }

  balance(): number {
    return this.store.getFundingUtxo()?.satoshis ?? 0;
  }

  /**
   * Build, sign, broadcast a single OP_RETURN anchor tx funded by the current UTXO,
   * and advance the funding chain. `data` is the exact OP_RETURN string (we pass
   * bsv.Anchor.buildAnchorPayload(...).json here).
   */
  async anchorData(data: string): Promise<AnchorBroadcast> {
    return this.runExclusive(async () => {
      const current = this.store.getFundingUtxo();
      if (!current) throw new Error('funding wallet not seeded (no UTXO)');
      if (current.satoshis < this.cfg.lowBalanceSats) {
        throw new Error(`funding balance ${current.satoshis} below floor ${this.cfg.lowBalanceSats}; refill ${this.address}`);
      }

      const spend = new bsv.Transaction.UnspentOutput({
        txId: current.txId,
        outputIndex: current.outputIndex,
        address: this.address,
        script: current.script,
        satoshis: current.satoshis,
      });

      const tx = new bsv.Transaction()
        .from(spend)
        .addData(data)
        .change(this.address)
        .feePerKb(this.cfg.feePerKb)
        .sign(this.privateKey);

      const txid = tx.id;
      const fee = tx.getFee();

      // Broadcast BEFORE advancing the stored UTXO.
      await this.broadcaster.broadcast(tx.serialize(), txid);

      // Roll the change output into the new funding UTXO.
      const changeOut = tx.getChangeOutput();
      let newUtxo: UtxoRef | null = null;
      if (changeOut) {
        const outputIndex = tx.outputs.indexOf(changeOut);
        newUtxo = {
          txId: txid,
          outputIndex,
          satoshis: changeOut.satoshis,
          script: changeOut.script.toString(),
          address: this.address,
          unconfirmed: true,
        };
      }
      await this.store.setFundingUtxo(newUtxo);
      return { txid, fee, newUtxo };
    });
  }
}
