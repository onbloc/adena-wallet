# @adena-wallet/ai-sdk

Client for the [Onbloc AI service](https://github.com/onbloc/onbloc-ai-service) and the
list of wallet actions the AI may request. It is a private workspace package.

It has no UI, holds no keys and never signs. The wallet injects storage, signing and the
action handlers, and the dependency only goes `adena-extension -> ai-sdk`. The lint config
blocks React, browser extension APIs and the GPL packages of this repository.

## Usage

```ts
import { ANSWER_CARD_KINDS, createAdenaAi } from '@adena-wallet/ai-sdk';

const ai = createAdenaAi({
  baseUrl: 'https://aiagent.dev.onbloc.xyz',
  origin: location.origin, // must be on the service's allow list
  tokenStore, // e.g. chrome.storage.session; clear it when the wallet locks
  signLogin, // signs the checked sign/MsgSignData login document
  handlers: { requestTransaction }, // asks the user, then signs and sends
  cards: ANSWER_CARD_KINDS, // the answer cards the wallet draws
});

// `owner` holds the funds and chats, `signer` is the key's own address.
const identity = { chainId: 'onyx-1', owner: address, signer: address };

for await (const event of ai.chat.send(identity, { text: 'What is my balance?' })) {
  if (event.type === 'messages') render(event.messages);
}
```

- `ai.chat`: `send`, `resume`, `cancel`, `findActiveRun`
- `ai.threads`: `list`, `getMessages`, `rename`, `delete`
- `ai.getPromptSuggestions`, `ai.reportProposalResult`, `ai.renewProposal`
- `ai.getRunLimits`, `ai.signIn`, `ai.signOut`, `ai.execute`

A message is never sent twice after a lost response, because an accepted run counts
against the request limit. When an `AiServiceError` has `runMayExist`, reload the thread.
The request may still be on its way, so a thread without the message does not show that it
was refused: do not offer to send it again. After a disconnect the stream continues by itself. Store
the `run` event to `resume` after the screen was closed. When `end` has `needsReload`, part
of the answer did not arrive, so load the thread with `getMessages`. When a run id was lost,
`findActiveRun` tells whether the thread still has an unfinished run.

The service deletes a chat some time after it was made, and a run for a deleted id would start
over in an empty thread. `send` therefore checks an existing `threadId` first and fails with
`not_found` before anything is sent. Offer a new chat then. A thread deleted between that
check and the run is refused by the service in the same way; a service that still creates
missing threads starts it over instead. The service also answers 404 to a run for a missing
assistant or graph, so `send` asks for the thread again: while it cannot tell that the thread
is gone, it fails with `unavailable`.

`progress` events carry every step of a run and replace the ones before. Steps can go back,
and `skipped` means that nothing was verified. An empty list ends them, so never show an
`active` step as done. While the connection is lost the list is empty, and it comes back after
a reconnect. A step can carry a `detail` and the event an `understood` restatement of the
request. Both are only shown.

`signOut(identity)` deletes that account's token. `signOut()` stops every login in flight
but leaves the token store to the host. Both only reach work of the same `AdenaAi`
instance, so call them in every page or worker that has one.

Callers that need a login at the same time share it. One that aborts its `signal` stops
waiting, and the login stops once no caller is left. A stopped login, by that or by
`signOut`, aborts its request and does not send a proof that was not sent yet. A signature
that `signLogin` already asked for is not cancelled; its result is dropped. `signLogin` gets
the login's `signal` as its third argument, to end whatever else it waits for.

Pages can share one token store. `tokenStore.exclusive(key, task)` must lock across all of
them (in an extension, with `navigator.locks`), so that a cancelled login removes only its
own token.

## Wallet actions

`actionDefinitions` in [`src/actions/registry.ts`](src/actions/registry.ts) lists every
action. `ai.execute` refuses unknown names, versions and fields, and actions the wallet did
not implement.

| Action | What it does |
| ------ | ------------ |
| `requestTransaction` | Asks the wallet to approve and send `/bank.MsgSend` and `/vm.m_call` messages |

A successful tool result is a proposal when its own `artifact.kind` is
`unsigned_transaction`. The tool's name is not read, so the service can add tools without a
wallet release. Fields nested below the artifact, the tool's `content` and answer text are
never read as a proposal. `request.storageDeposit` is an estimate to show, never a limit to
sign.

The artifact carries an integer `schema_version`; without one it is version 1, the only
version this package reads. Any other version is `invalid` with `unsupported_version`, which
means that the wallet needs an update. The service must raise the version for every change
that affects what is signed or what a field means. Within a version it may add optional
fields to the artifact or its `storage_deposit`: they are dropped. Messages stay exact, so a
new message field or type is refused.

`proposal.display` holds what is only shown: `verification`, when the service simulated exactly
these messages, `estimatedOutput`, and `calls` with the argument names of the realm calls. None
is part of the request. Format an amount from the signed argument, and scale it only when the
wallet's own decimals for the token match. A missing
`verification` is normal, for example before an account's first transaction, and must not stop
a signature. The service does not check that the balance covers the network fee; the wallet does.

A `proposal` message only describes a transaction. Call `ai.execute` when the user clicks:

```ts
if (message.kind === 'proposal' && message.proposal.status === 'valid') {
  await ai.execute(identity, {
    name: 'requestTransaction',
    version: 1,
    params: message.proposal.request,
  }, { threadId });
}
```

The handler must check the request again with `parseTransactionRequest` and
`assertTransactionRequestUsable` where it is received and right before signing.

When a proposal ends as `rejected`, `confirmed` or `failed`, tell the service with
`ai.reportProposalResult(identity, { threadId, proposalId }, result)`. The handler gets the
`threadId` in its context.

When the answer says `canFollowUp`, `ai.chat.followUp(identity, { threadId, proposalId })` lets
the AI reply to that result without a new message. The first reply to a result does not count
against the request limit, but another one does, so start it once, and only for a transaction the
user just sent.

To add an action, add its definition to the registry and its handler to the wallet.

Session accounts use the same action with a different `signer`. The service cannot sign
them in yet, so `signIn` refuses them with `unsupported_account`.

An expired proposal is never sent. `ai.renewProposal(identity, threadId, request)` checks the same
transaction again without a run. A `renewed` one has the same id and messages with a new expiry;
show it and let the user approve it again. With `new_proposal_required`, such as for a swap that
needs a new quote, ask for it in the chat.

## Answer cards

A successful tool result is a card when its own `artifact.kind` is one of `ANSWER_CARD_KINDS`.
The service makes only the cards named in the `cards` option, and none without it. A card that
is unknown, invalid, of another account or chain, or not named in `cards` is left out, because
the answer's text is enough without it. This also holds for the cards already in a thread.
Naming any card also asks for the next actions of a proposal (`display.nextActions`).

An `input_request` card is a form for a missing value or an unclear request. Send the text of
`inputRequestMessage(card, answers)` as an ordinary message. The AI wrote the `request` and the
option values, so show what will be sent. It approves nothing.

A `deposit_address` card carries no address: draw the wallet's own one.

A `verification_stopped` card comes instead of a proposal when the node could not simulate it. There
is nothing to sign, so offer to ask again.

To add a card, add its type and parser to [`src/cards/registry.ts`](src/cards/registry.ts) and
its view to the wallet.

## Development

```
pnpm --filter @adena-wallet/ai-sdk test
pnpm --filter @adena-wallet/ai-sdk lint
pnpm --filter @adena-wallet/ai-sdk build
```
