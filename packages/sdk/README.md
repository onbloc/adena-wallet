# Adena Wallet SDK

The Adena Wallet SDK is a TypeScript-based library designed to interact with the Adena Wallet and TM2 Wallet.

This SDK provides various functionalities, including transaction signing, arbitrary message signing (gno sign-data / ADR-036), wallet connection, network switching, etc.

(NPM Published at https://www.npmjs.com/package/@adena-wallet/sdk)

## Adena Wallet

- [Docs](https://docs.adena.app)
- [Extension](https://www.adena.app/)

## Installation

Install the SDK via npm:

```
npm install @adena-wallet/sdk
```

Or via yarn:

```
yarn add @adena-wallet/sdk
```

## Basic Usage

Here is a basic example of how to use the SDK:

```
import { AdenaSDK, AdenaWalletProvider } from '@adena-wallet/sdk';

// `WalletProvider` is the interface; pass a concrete provider —
// `AdenaWalletProvider` for the extension, `GnoWalletProvider` /
// `GnoSocialWalletProvider` for a locally held key.
const walletProvider = new AdenaWalletProvider();
const adenaSDK = new AdenaSDK(walletProvider);

// Connect to the wallet
adenaSDK.connectWallet().then(() => {
  console.log('Wallet connected');
});

// Retrieves account information
adenaSDK.getAccount().then((account) => {
  console.log('Account:', account);
});
```

## SDK Functions

### `connectWallet`

Connects to a wallet via the SDK.

**Example:**

```
adenaSDK.connectWallet().then(() => {
  console.log('Wallet connected');
});
```

### `disconnectWallet`

Disconnects from a wallet via the SDK.

**Example:**

```
adenaSDK.disconnectWallet();
```

### `getConnectionState`

Retrieves the current connection state of a wallet.

**Example:**

```
const state = adenaSDK.getConnectionState();
console.log('Connection state:', state);
```

### `onConnectionChange`

Sets up a listener for connection state changes.

**Example:**

```
adenaSDK.onConnectionChange({
  callback: (event) => {
    console.log('Connection event:', event);
  },
});
```

### `offConnectionChange`

Removes a previously set connection state change listener.

**Example:**

```
const listener = (event) => {
  console.log('Connection event:', event);
};

adenaSDK.onConnectionChange({ callback: listener });

// Later, remove the listener
adenaSDK.offConnectionChange({ callback: listener });
```

### `isConnected`

Checks if a wallet is currently connected.

**Example:**

```
adenaSDK.isConnected().then((response) => {
  console.log('Is connected:', response.status);
});
```

### `getAccount`

Retrieves account information from the connected wallet.

**Example:**

```
adenaSDK.getAccount().then((account) => {
  console.log('Account:', account);
});
```

### `getNetwork`

Retrieves network information from the connected wallet.

**Example:**

```
adenaSDK.getNetwork().then((network) => {
  console.log('Network:', network);
});
```

### `switchNetwork`

Switches the wallet to a different network. With `GnoWalletProvider`, an unreachable RPC returns
`NETWORK_TIMEOUT` and leaves the previously connected network active.

**Example:**

```
adenaSDK.switchNetwork({ chainId: 'new-chain-id' }).then((response) => {
  console.log('Network switch:', response.status, response.type);
});
```

### `addNetwork`

Adds a new network to the wallet.

**Example:**

```
adenaSDK.addNetwork({
  chainId: 'new-chain-id',
  chainName: 'New Network',
  rpcUrl: 'New Chain RPC URL',
}).then(() => {
  console.log('Network added');
});
```

### `signTransaction`

Signs a transaction with the connected wallet.

**Example:**

```
const tx = {
    /** specific message types */
    messages: Any[];
    /** transaction costs (fee) */
    fee?: TxFee;
    /** the signatures for the transaction */
    signatures: TxSignature[];
    /** memo attached to the transaction */
    memo: string;
};

adenaSDK.signTransaction({ tx }).then((response) => {
  console.log('Signed transaction:', response.encodedTransaction);
});
```

### `broadcastTransaction`

Broadcasts a signed transaction to the network.

**Example:**

```
const tx = {
    /** specific message types */
    messages: Any[];
    /** transaction costs (fee) */
    fee?: TxFee;
    /** the signatures for the transaction */
    signatures: TxSignature[];
    /** memo attached to the transaction */
    memo: string;
};

adenaSDK.broadcastTransaction({ tx }).then((response) => {
  console.log('Broadcast response:', response);
});
```

### `signArbitrary`

Signs arbitrary off-chain data with the connected account as a gno sign-data proof ([spec](https://github.com/gnolang/gno/pull/6322)), the `sign/MsgSignData` document of [ADR-036](https://github.com/cosmos/cosmos-sdk/blob/main/docs/architecture/adr-036-arbitrary-signature.md) bound to a chain, an origin and a purpose. Use it to prove that a user controls an address (e.g. sign-in, ownership checks) — nothing is broadcast and no funds move. `gnokey verify-data` and tm2's `std.VerifySignDataProof` accept the same proofs.

**Parameters:**

- signer: Address expected to sign. The wallet answers `ACCOUNT_MISMATCH` if it is not the current account
- data: Text shown to the user and signed as-is (non-empty, at most 4096 bytes, no control character but the line feed, no U+2028/U+2029/U+FFFD)
- purpose: What the proof is for, as your service names it (e.g. `auth/SignIn`): 1 to 64 ASCII letters, digits, `.`, `_`, `/` or `-`. Give each use its own purpose

The signed document is a single `sign/MsgSignData` message with zero account number, sequence and fee. `chain_id` carries the connected network, whose id must be 1 to 50 ASCII letters, digits, `.`, `_`, `/` or `-` (the wallet refuses to sign for any other), and the message carries the `origin` of the requesting page and the `purpose`, so a proof issued for one network, one service or one use cannot be replayed at another. The origin is never a parameter: the Adena extension reads it from the browser, and `GnoWalletProvider` uses `location.origin` (it answers `INVALID_FORMAT` where there is none, e.g. outside a browser).

> Note: Requires an Adena extension version that signs the gno sign-data format. Older versions, including ones that sign the legacy `{signer, data}` document, answer `UNSUPPORTED_TYPE`. On any failure, `message` names the reason (e.g. `purpose is required`, `data holds U+0009 at index 4: ...`).

**Example:**

```typescript
const account = await adenaSDK.getAccount();
const nonce = await fetchNonceFromServer();

const response = await adenaSDK.signArbitrary({
  signer: account.data.address,
  data: `Sign in to example.com\nNonce: ${nonce}`,
  purpose: 'auth/SignIn',
});

// response.data structure:
// {
//   signed: {
//     chain_id: "gnoland1",
//     account_number: "0",
//     sequence: "0",
//     fee: { amount: [], gas: "0" },
//     msgs: [{ type: "sign/MsgSignData", value: { signer: "g1...", data: "Sign in to example.com\nNonce: ...", origin: "https://example.com", purpose: "auth/SignIn" } }],
//     memo: ""
//   },
//   signature: {
//     pubKey: { typeUrl: "/tm.PubKeySecp256k1", value: "<base64 compressed key>" },
//     signature: "<base64 r||s>"
//   }
// }
```

### `onChangeAccount`

Sets up a listener for account changes.

**Example:**

```
adenaSDK.onChangeAccount({
  callback: (account) => {
    console.log('Account changed:', account);
  },
});
```

### `onChangeNetwork`

Sets up a listener for network changes.

**Example:**

```
adenaSDK.onChangeNetwork({
  callback: (network) => {
    console.log('Network changed:', network);
  },
});
```

## Multisig Functions

### `createMultisigAccount`

Creates a new multisig account with specified signers and threshold.

**Parameters:**

- signers: Array of signer addresses
- threshold: Minimum number of signatures required
- noSort (Optional): Whether to skip sorting signers

**Example:**

```typescript
const multisigAccountParams = {
  signers: [
    "g1signer1address...",
    "g1signer2address...",
    "g1signer3address...",
  ],
  threshold: 2,
  noSort: true,
};

await adenaSDK.createMultisigAccount(multisigAccountParams);
```

### `createMultisigTransaction`

Creates a multisig transaction that can be signed by multiple signers. Returns the unsigned
amino transaction that should be shared with all signers.

> Note: This transaction must be created from a multisig account. Make sure you have switched to the multisig account in Adena wallet before calling this method.

**Parameters:**

- messages: Array of transaction messages
- fee: `{ gasFee, gasWanted }`, both as strings (`gasFee` is a `<amount><denom>` coin)
- memo (Optional): Transaction memo
- networkInfo (Optional): `{ chainId, rpcUrl }` to pin the transaction to a specific network

**Example:**

```typescript
const multisigTxParams = {
  messages: [
    {
      type: "/vm.m_call",
      value: {
        caller: "g1multisigaddress...",
        send: "",
        max_deposit: "",
        pkg_path: "gno.land/r/gnoland/wugnot",
        func: "Approve",
        args: ["g1recipient...", "1000"],
      },
    },
  ],
  fee: {
    gasFee: "6113ugnot",
    gasWanted: "6112955",
  },
  memo: "",
};

const response = await adenaSDK.createMultisigTransaction(multisigTxParams);

// response.data structure:
// {
//   tx: {
//     msg: [...],
//     fee: { gas_wanted: "6112955", gas_fee: "6113ugnot" },
//     signatures: null,
//     memo: ""
//   }
// }
```

The signing methods take a multisig document — the transaction plus the account context it
is signed against. Adena no longer returns that context from `createMultisigTransaction`, so
assemble it from `getAccount` and `getNetwork`:

```typescript
const account = await adenaSDK.getAccount();
const network = await adenaSDK.getNetwork();

const multisigDocument = {
  tx: response.data.tx,
  chainId: network.data.chainId,
  accountNumber: account.data.accountNumber,
  sequence: account.data.sequence,
};
```

### `signMultisigTransaction`

Signs a multisig transaction with the current account. This method adds your signature to an existing multisig transaction document.

**Parameters:**

- multisigDocument: `{ tx, chainId, accountNumber, sequence }`
- multisigSignatures (Optional): only for 2nd signer onwards, from previous signer's result

**Example:**

```typescript
// Signer 1: Received multisigDocument from createMultisigTransaction
const signer1Response = await adenaSDK.signMultisigTransaction({ multisigDocument });

// Signer 2: Received result from Signer 1
const { multisigDocument: doc2, multisigSignatures: sigs2 } = signer1Response.data.result;

const signer2Response = await adenaSDK.signMultisigTransaction({
  multisigDocument: doc2,
  multisigSignatures: sigs2,
});

// Signer 3: Received result from Signer 2
const { multisigDocument: doc3, multisigSignatures: sigs3 } = signer2Response.data.result;

const signer3Response = await adenaSDK.signMultisigTransaction({
  multisigDocument: doc3,
  multisigSignatures: sigs3,
});
```

Each collected signature is an amino secp256k1 signature:

```typescript
// {
//   pub_key: { "@type": "/tm.PubKeySecp256k1", value: "A1b2..." },
//   signature: "c3D4..."
// }
```

### `broadcastMultisigTransaction`

Broadcasts a multisig transaction once enough signatures have been collected to meet the threshold requirement.

> Important: This method must be called from the same multisig account that created the transaction. Switch to the multisig account in Adena wallet before broadcasting.

**Parameters:**

- multisigDocument: from the final signer's result
- multisigSignatures: from the final signer's result

**Example:**

```typescript
// Received result from the final signer (when threshold is met)
const { multisigDocument, multisigSignatures } = finalSignerResponse.data.result;

await adenaSDK.broadcastMultisigTransaction({ multisigDocument, multisigSignatures });
```

## Utility Functions

### `TransactionBuilder`

Generate transaction data.

- `makeMsgSendMessage`: Generates a `MsgSend` of bank transaction message.
- `makeAddPackageMessage`: Generate a `AddPackage` of vm transaction message.
- `makeMsgCallMessage`: Generate a `MsgCall` of vm transaction message.
- `makeMsgRunMessage`: Generates a `MsgRun` of vm transaction message.
- `makeMsgEnablePackageMessage`: Generates a `MsgEnablePackage` of vm transaction message.
- `makeMsgRejectPackageMessage`: Generates a `MsgRejectPackage` of vm transaction message.
- `makeMsgCreateSessionMessage`: Generates a `MsgCreateSession` of auth transaction message.
- `makeMsgRevokeSessionMessage`: Generates a `MsgRevokeSession` of auth transaction message.
- `makeMsgRevokeAllSessionsMessage`: Generates a `MsgRevokeAllSessions` of auth transaction message.

**Example:**

```
const tx = TransactionBuilder.create()
  .messages(
    makeMsgSendMessage({
      from_address: account.data?.address || '',
      to_address: account.data?.address || '',
      amount: '1ugnot',
    }),
    makeMsgRunMessage({
      caller: account.data?.address || '',
      send: '',
      max_deposit: '',
      max_send: '', // Maximum coins the run may send from the caller's account.
      package: { name: 'main', path: '', files: [{ name: 'main.gno', body: 'package main\nfunc main() {}' }] },
    }),
  )
  .memo('memo')
  .build();
```

### Sign-data Verification

Verify a `signArbitrary` proof anywhere — in the browser or on a server — without a wallet or network access.

- `verifyArbitrarySignature(proof, expected?)`: Resolves `true` only when the public key derives the signer address, the document is the canonical sign-data form, and the signature is a valid low-S Secp256k1 signature over it. Any field in `expected` (`signer`, `chainId`, `data`, `origin`, `purpose`) must match too; `origin` may be a list of the origins you accept. Proofs in the earlier `{ signer, data }` format are refused. Never throws; malformed input resolves to `false`.
- `checkArbitrarySignature(proof, expected?)`: Same checks, resolving `{ valid: true, content }` or `{ valid: false, error }` with the reason (e.g. `origin is "https://a.example", expected "https://b.example"`, or that the proof is in the earlier `{ signer, data }` format).
- `parseArbitrarySignDoc(doc)`: Returns `{ chainId, signer, data, origin, purpose }`, or `null` if the document is not a single valid `sign/MsgSignData` message.
- `makeArbitrarySignDoc({ chainId, signer, data, origin, purpose })`: Builds the document that is signed.
- `relayOriginOf(url)`: The origin of proofs made in Adena Mobile over the relay for the site at `url` (see [Adena Mobile](#adena-mobile)).
- `getArbitrarySignBytes(doc)`: Serializes a document into the signed bytes (sorted JSON, byte-identical to `@cosmjs/amino`'s `serializeSignDoc`).

> Always pin `signer`, `chainId`, your own `origin`, the `purpose` and the exact `data` (including a single-use nonce) when verifying, otherwise a valid proof can be replayed. A server that reads the proof from raw JSON should also refuse duplicate keys, as tm2's `std.VerifySignDataProof` does.

**Example:**

```typescript
import { verifyArbitrarySignature } from '@adena-wallet/sdk';

const isValid = await verifyArbitrarySignature(response.data, {
  signer: account.data.address,
  chainId: 'gnoland1',
  data: `Sign in to example.com\nNonce: ${nonce}`,
  origin: 'https://example.com',
  purpose: 'auth/SignIn',
});
```

## Adena Mobile

`@adena-wallet/sdk/mobile` connects a web page to the Adena app on a phone. It has no UI: draw the state it publishes.

```typescript
import { AdenaMobile } from '@adena-wallet/sdk/mobile';

const adena = new AdenaMobile({ dapp: { name: 'My dApp', icon: 'https://example.com/icon.png' } });

adena.subscribe(({ status, account, pairing, requests, walletLink }) => render(/* … */));
adena.start(); // Restores the session of an earlier visit.

const account = await adena.connect({ chainId: 'gnoland-1' });
const { hash } = await adena.signAndBroadcast({
  messages: [{ type: '/vm.m_call', value: { caller: account.address, send: '', pkg_path: 'gno.land/r/demo/foo', func: 'Bar', args: [] } }],
});
```

| The page runs on | `connect` | A request |
|---|---|---|
| a computer | Draw `pairing.uri` as a QR code; the user scans it in Adena | Adena gets a push notification |
| the phone that has Adena | Adena opens by itself | Adena opens by itself |

Answers come back over an end-to-end encrypted relay in both cases, so the page keeps its state. A browser may block a link opened without a tap: whenever `walletLink` is set, also show a button that calls `adena.openWallet()`. On iOS the user goes back to the browser by themselves.

- `connect({ chainId? })` resolves once the user approves. `cancelConnect()` stops waiting; a connection the wallet approves after that is ended, also after a reload of the tab. A pairing is valid for 5 minutes, a session for 7 days.
- `signTransaction(params, options?)`, `signAndBroadcast(params, options?)` take `{ messages, memo?, gasWanted?, gasFee? }`; Adena estimates the fee when it is left out.
- `signArbitrary({ data, purpose, signer? }, options?)` returns the same proof as the extension, with another origin (below).
- `disconnect()` ends the session on both sides. The page is disconnected at once. If the wallet could not be told, it rejects with `DISCONNECT_PENDING`; the SDK tries again while the page is open and on later visits, and so does another `disconnect()`.
- `getState()` returns the same object until something changes, for `useSyncExternalStore`.
- `onResumedAnswer(listener)` gets answers to requests made before the page was reloaded, which a phone browser may do while Adena is in front.
- `options.expiresInMs` is how long the user has to answer: 5 minutes by default, 23 hours 55 minutes at most.

Methods reject with `AdenaMobileError`, whose `code` is one of `AdenaMobileErrorCode` or of the wallet's (`WalletErrorCode`, e.g. `USER_REJECTED`).

> After `TRANSACTION_PENDING` (`error.data.hash` names the transaction), `REQUEST_EXPIRED`, `NOT_CONNECTED` or `CANCELED` a transaction may still be on chain or be approved. Look it up before asking the user to send it again. A request the relay did not confirm keeps waiting until its deadline, as the wallet may have it, and is sent again under the same id, also after a reload of the tab; `RELAY_ERROR` means it was not sent.

Released wallets use `ADENA_RELAY_URL` (the default), QA builds `ADENA_DEV_RELAY_URL`; both sides must use the same one. The site must be https; in development set `dapp.url`.

### Accepting proofs made over the relay

Adena knows a site connected over the relay only from what it declared, so such a proof does not carry your https origin but `adena-relay://<host>`. Verifiers refuse it until you accept that origin:

```typescript
import { relayOriginOf, verifyArbitrarySignature } from '@adena-wallet/sdk';

await verifyArbitrarySignature(proof, {
  signer, chainId, data, purpose,
  origin: ['https://example.com', relayOriginOf('https://example.com')],
});
```

> Another site can name yours when it connects and ask for a proof with your relay origin; Adena warns the user, but nothing prevents it. Accept the relay origin only for purposes where a proof obtained that way does little harm, and keep the nonce single-use and short-lived.

## Development Setup

The SDK lives in the [adena-wallet](https://github.com/onbloc/adena-wallet) monorepo at `packages/sdk`. Set up Node.js and pnpm as described in its [Local Setup](https://github.com/onbloc/adena-wallet#local-setup), then run from the repository root:

```bash
pnpm build:sdk
pnpm --filter @adena-wallet/sdk test
pnpm --filter @adena-wallet/sdk lint
```

## License

This project is licensed under the MIT License.
