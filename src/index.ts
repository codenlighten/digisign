// Public API surface for the digisign autograph engine.
export { loadConfig, type Config, type Network } from './config.js';
export { Store, type UtxoRef, type AnchorRecord } from './store/store.js';
export { MockBroadcaster, WhatsOnChainBroadcaster, type Broadcaster } from './chain/broadcaster.js';
export { FundingWallet, type AnchorBroadcast } from './chain/funding.js';
export { anchorHash, verifyAnchor, type AnchorOutcome } from './chain/anchor.js';
export {
  identityFromPrivateKey,
  identityFromDid,
  randomIdentity,
  addressForDid,
  type Identity,
} from './identity/did.js';
export {
  buildCredential,
  verifyCredential,
  type AutographCredential,
  type CardRef,
  type ImageRef,
} from './autograph/credential.js';
export { signBuffer, verifyBuffer, type DetachedSignature } from './autograph/signature.js';
export {
  renderStrokesToPng,
  cleanScannedSignature,
  compositeAutograph,
  imageRef,
  type Stroke,
  type Placement,
} from './image/composite.js';
export { embedPayload, extractPayload, type EmbedPayload } from './image/embed.js';
export { issueAutograph, verifyAutographFile, type IssueInput, type IssueResult } from './pipeline.js';
