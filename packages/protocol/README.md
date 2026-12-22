# @adena-wallet/protocol

Wire protocols between dApps and Adena. Private: it is not published, and `@adena-wallet/sdk` bundles the parts it uses.

| Path | Protocol |
|---|---|
| `src/connect` | Connecting a dApp to Adena Mobile over the Adena relay: pairing links, encryption, messages, lifetimes |

The relay server and the message table are documented in `adena-push-service` `docs/relay.md`.
`src/connect/__tests__/vectors.json` holds test vectors produced by the wallet's own implementation.
