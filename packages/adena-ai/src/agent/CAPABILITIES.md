# What the assistant can do (capability list)

`agent.describeCapabilities({ allowTransactionPreparation?, allowRealmCalls?, signal? })` returns the
list for the app's own screen (a "what can I ask" button); the flags are the ones the run gets. It is
written down in code (`capabilities.ts`), not asked of the model, so it costs no model call and cannot
promise what the host has not switched on:

```ts
{ id: 'transfer', kind: 'prepare', title: { en: 'Send tokens', ko: '토큰 보내기' },
  description: { en, ko }, examples: { en: ['Send 1 GNOT to carol'], ko: ['carol에게 1 GNOT 보내줘'] } }
```

- Always: `explain`, `balance`, `history`, `token_info`, `nfts` (reads through the Onbloc source, which
  is the standard setup; an agent whose harness has no read source would still list them). `approvals`
  when the wallet can list allowances.
- With `allowTransactionPreparation` and a wallet: `transfer`, `approve` (when the wallet builds
  them), `swap` (when the host passed `swap`, named after its `provider`).
- With `allowRealmCalls` as well, and a wallet that builds realm calls: `realm_call`, and one
  `realm:<id>` entry per catalog action. The catalog lists them through the optional
  `RealmCatalog.list()` (`createRealmCatalog` has it); a catalog without it is proposed as before
  but not listed. A catalog action's `title`, `description` and `examples` are the host's words, shown
  in both languages as written, so write them in the language of your users.
- `kind` is `explain` (answers in words), `read`, `prepare` (an unsigned transaction the user
  reviews) or `handoff` (the app's own screen). The examples are sentences that work, with made-up
  names and amounts: the app can show them or put one in the input box; they are illustrations, not
  commands that run themselves.

The same list answers the question in chat. A request that asks about the assistant itself ("What can
you do?", "what do you support", "지원하는 기능 알려줘", "뭘 할 수 있어?") gets the list as a reply
written by code, in the user's language, one example each; no model call after the classification.
The words are specific (a question about a token, "what can I do with my GNOT?", is not it), and it
applies on every route except `prepare` and `call`, which are actions. The list is fixed text: when
a read the source offers changes, the list must be edited to match.
