# digisign — digital autographs for VerifiedGrades trading cards

Turn a signer's handwritten autograph into a **cryptographically verifiable** mark
on a digital trading card: ECDSA-signed, anchored on the BSV blockchain, and bound
to a VerifiedGrades certificate. Built on [`@smartledger/bsv`](https://www.npmjs.com/package/@smartledger/bsv).

## What "digital autograph" means here

A picture of a signature is just pixels — anyone can copy it. digisign separates
three layers and binds them together:

1. **Visual autograph** — the handwritten strokes rendered onto the card (cosmetic).
2. **Cryptographic autograph** — a Bitcoin-Signed-Message over the autograph image
   bytes. Only the signer's key could produce it; it breaks if a pixel changes.
3. **Identity binding** — the signer is a `did:smartledger:<pubkey>`. The DID embeds
   the public key, so signatures verify with no registry lookup. Binding the DID to
   a *real* person (this key is really the athlete) is what the VerifiedGrades
   attestation / DID:web layer provides.

These are wrapped in a W3C-shaped **AutographCredential** whose `proof` is itself a
BSM signature over the canonical credential. That credential is then:

- **anchored on-chain** — `OP_RETURN` of `sha256(credential)`, miner-timestamped,
  immutable (the `bsv.Anchor` protocol), and
- **embedded in the PNG** — a `tEXt` chunk so provenance travels with the file, and
- **stored server-side** — for fast lookup and revocation.

Three redundant legs of provenance, on purpose.

## Pipeline

```
capture (live strokes | scanned ink)
   → transparent PNG overlay
   → composite onto card art          → final image
   → hash both images
   → signer BSM-signs the overlay     → detached autograph signature
   → assemble + self-sign credential  → AutographCredential
   → anchor sha256(credential) on-chain (platform-funded, UTXO-chained)
   → embed credential+anchor+overlay into the final PNG
   → persist record
```

Verification reverses it: extract the embedded credential → check the proof against
the issuer DID → check the detached autograph signature against the overlay bytes →
confirm the on-chain `OP_RETURN` commits to the same credential.

## The funding wallet & UTXO chaining

The platform pays for every anchor from a single funding key. To anchor many
autographs back-to-back without waiting for confirmations, each anchor tx **spends
the change of the previous one** — a UTXO chain. `FundingWallet`:

- serializes all spends through a mutex (concurrent spends of one UTXO would fork
  the chain and get rejected),
- advances the stored UTXO **only after** a successful broadcast (crash-safe retry),
- persists the current UTXO reference to the store after every tx.

In production back the store with a real DB and use a row lock / conditional write
on the funding UTXO row.

## Run the demo (offline, no network)

```bash
npm install
npm run demo          # issues two autographs, chains the funding UTXO, verifies
npx tsx scripts/tamper-check.ts   # proves mutation breaks verification
```

The demo uses `MockBroadcaster` and a synthetic funding UTXO, so it touches no
network. Output cards are written to `./out/`.

## Going live

1. Set `DIGISIGN_BROADCASTER=whatsonchain`, `DIGISIGN_FUNDING_WIF=<wif>` (see
   `.env.example`). Fund the printed funding address.
2. `FundingWallet.seedFromNetwork()` to pick up the funding UTXO.
3. Replace the dev signer with the real signing path — see below.

## Layout

| Module | Responsibility |
| --- | --- |
| `src/identity/did.ts` | DIDs, key→address, DID→verifying-address |
| `src/autograph/signature.ts` | detached BSM autograph sign/verify |
| `src/autograph/credential.ts` | build / sign / verify the AutographCredential |
| `src/image/composite.ts` | strokes→PNG, scanned cleanup, composite, hashing |
| `src/image/embed.ts` | embed/extract credential in PNG `tEXt` chunk |
| `src/chain/funding.ts` | platform funding wallet + UTXO chaining |
| `src/chain/anchor.ts` | build/verify the on-chain anchor |
| `src/chain/broadcaster.ts` | Mock / WhatsOnChain broadcasters |
| `src/store/store.ts` | funding UTXO ref + autograph records (JSON, swappable) |
| `src/pipeline.ts` | `issueAutograph` / `verifyAutographFile` orchestration |

## Open design decisions (see chat)

- **Signer key custody** — dev path holds the key locally. Production should hand
  signing to `wallet.smartledger.technology` so the signer's private key never
  leaves their wallet (`signature.ts` is the seam: swap `signBuffer` for a remote
  wallet call returning the same BSM string).
- **Revocation** — `bsv.StatusList` for forged/disputed autographs; the store
  already carries a `status` field.
- **VC interop** — optionally re-issue as a full GDAF/VcJwt credential for external
  W3C verifiers and selective disclosure.
