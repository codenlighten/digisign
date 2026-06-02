// Broadcaster abstraction. Anchoring should not care HOW a tx reaches miners.
//
// - MockBroadcaster: offline; accepts the tx, returns its txid. Lets the whole
//   pipeline (and the UTXO-chaining logic) run and be tested with zero network.
// - WhatsOnChainBroadcaster: posts raw tx hex to WoC; also fetches UTXOs to seed
//   the funding wallet. Swap in ARC/your-own-node by implementing this interface.
import type { Network } from '../config.js';
import type { UtxoRef } from '../store/store.js';

export interface BroadcastResult {
  txid: string;
}

export interface Broadcaster {
  broadcast(rawTxHex: string, txid: string): Promise<BroadcastResult>;
  /** Optional: fetch spendable outputs for an address (to seed/refill funding). */
  fetchUtxos?(address: string): Promise<UtxoRef[]>;
}

export class MockBroadcaster implements Broadcaster {
  public readonly seen: string[] = [];
  async broadcast(_rawTxHex: string, txid: string): Promise<BroadcastResult> {
    this.seen.push(txid);
    return { txid };
  }
}

export class WhatsOnChainBroadcaster implements Broadcaster {
  private base: string;
  constructor(network: Network) {
    const net = network === 'mainnet' ? 'main' : 'test';
    this.base = `https://api.whatsonchain.com/v1/bsv/${net}`;
  }

  async broadcast(rawTxHex: string, expectedTxid: string): Promise<BroadcastResult> {
    const res = await fetch(`${this.base}/tx/raw`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ txhex: rawTxHex }),
    });
    const text = (await res.text()).trim();
    if (!res.ok) throw new Error(`broadcast failed (${res.status}): ${text}`);
    const txid = text.replace(/^"|"$/g, '');
    if (txid && txid !== expectedTxid) {
      // WoC echoes the txid; a mismatch means our local txid computation drifted.
      throw new Error(`txid mismatch: local=${expectedTxid} woc=${txid}`);
    }
    return { txid: txid || expectedTxid };
  }

  async fetchUtxos(address: string): Promise<UtxoRef[]> {
    const res = await fetch(`${this.base}/address/${address}/unspent`);
    if (!res.ok) throw new Error(`utxo fetch failed (${res.status})`);
    const rows = (await res.json()) as Array<{ tx_hash: string; tx_pos: number; value: number }>;
    // WoC doesn't return the script; caller rebuilds the P2PKH script from the address.
    return rows.map((r) => ({
      txId: r.tx_hash,
      outputIndex: r.tx_pos,
      satoshis: r.value,
      script: '', // filled in by FundingWallet.seedFromAddress
      address,
      unconfirmed: false,
    }));
  }
}
