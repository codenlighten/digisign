// Central runtime configuration. Everything secret/environmental flows through here.
import process from 'node:process';

export type Network = 'mainnet' | 'testnet';

export interface Config {
  network: Network;
  /** Fee rate in sat/KB for anchor transactions. */
  feePerKb: number;
  /** Minimum funding-wallet balance (sats) below which we refuse to anchor and warn. */
  lowBalanceSats: number;
  /** WIF of the platform funding key that pays for anchor transactions. */
  fundingWif: string | undefined;
  /** Where the JSON datastore (UTXO reference + autograph records) lives. */
  dataDir: string;
  /** Broadcaster backend. 'mock' never touches the network (offline/dev). */
  broadcaster: 'mock' | 'whatsonchain';
  /** Output directory for generated card images. */
  outDir: string;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const network = (process.env.DIGISIGN_NETWORK as Network) || 'mainnet';
  return {
    network,
    feePerKb: Number(process.env.DIGISIGN_FEE_PER_KB ?? 50),
    lowBalanceSats: Number(process.env.DIGISIGN_LOW_BALANCE_SATS ?? 5000),
    fundingWif: process.env.DIGISIGN_FUNDING_WIF,
    dataDir: process.env.DIGISIGN_DATA_DIR ?? '.data',
    broadcaster: (process.env.DIGISIGN_BROADCASTER as Config['broadcaster']) ?? 'mock',
    outDir: process.env.DIGISIGN_OUT_DIR ?? 'out',
    ...overrides,
  };
}
