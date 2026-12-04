# Token swaps (hand-off to the host's swap screen)

The agent never prepares or sends a swap: a swap needs a route, a quote, a minimum amount out and a
deadline, which no user writes, so the host's swap screen quotes, asks and signs. A swap that names no
realm is GnoSwap's: the replies say so. When the host passes `swap: { provider?, tokens? }` (and `onAction`) to `new AIAgent(...)` and the
run permits preparation, a request such as "swap 1 GNOT for GNS" or "1 GNOT를 GNS로 바꿔줘" ends in
`onAction({ kind: 'handoff', component: 'swap', provider: 'GnoSwap', request: { from: 'GNOT', to: 'GNS', amount: '1' } })`; the host opens its
screen, prefilled. Without `swap` a swap is declined as before.

1. The router is not changed (a swap is a request it sends to `chat`; adding a route was not worth
   the router's measured fragility). The fallback runs for a request sent to `chat` or
   `clarification`, and for one sent to `prepare` whose parser has nothing to complete.
2. Code decides first, by words (`swapCommands`): a command, a polite ask or a wish with `swap`,
   `exchange`, `convert`, `trade`, `스왑`, `교환`, `환전`, `바꿔줘`. A question ("how do I swap"), a
   negation, a retraction, the past ("I swapped"), a rate ("exchange rate") or two swaps is none or
   asks for one at a time. Without those words the model is not called: a request that is no swap
   costs nothing.
3. One model call reads `{from, to, amount}` as JSON. Code then checks it against the user's words
   (`swapEvidence`): both tokens are written and, when the host lists them (`tokens`, default the
   agent's `tokenSymbols`), known; the words say which is given ("for/to/into", "를 … 로", "에서 …
   로"), and a reading that has the two the wrong way round is turned the right way; an amount is a
   plain number next to the token given. A number beside the token received ("swap GNOT for 10 GNS"),
   a share or a price is asked about, never passed. No amount written: the screen is opened without
   one. A reading the words do not settle is asked about, in one sentence to restate.
4. The reply is written by code, not by the model: "Opening GnoSwap's swap screen: 1 GNOT → GNS. It
   shows the quote and asks you to confirm; nothing has been swapped yet." (English unless the text
   has Hangul). `provider` (default `GnoSwap`) names the exchange in that sentence and in the action; the host's screen is the one that quotes. If `onAction` throws, the reply says the screen could not be opened.
5. The turn diagnostic `swap` is `opened`, `asked` or `failed`.

A swap request that writes a realm path ("swap 1 GNOT for GNS with gno.land/r/x/dex.Swap") is not
handed to the swap screen: it is the user's own choice of realm, so the realm call flow reads that
realm's indexed function and prepares the call for the user to review, as for any named realm.
Nothing restricts which realms a user may name (`allowRealmCalls`). Not covered: buying ("buy 10 GNS
with GNOT"), which states the amount received and is not handed over. `make bench SET=para` and
`SET=held` include "a swap handed to the app" with the host's swap screen; the other swap scenarios
run without one. `SET=route` has the screen's edges with it: no amount, the direction the words give
against the order of the tokens, an amount of the token received, an unknown token, two swaps, a
question, a refusal, "what is a swap", and a realm the user wrote. The benchmark fails any scenario
that expects no swap if the screen was asked to open.
