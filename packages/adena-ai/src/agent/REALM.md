# Realm calls (`src/agent`)

Calling a function of a realm the user names, and proposing one from the host's catalog when the user names none. The
result is a `realm_call` [action](README.md#what-the-host-receives-one-action).

## Realm function calls

`agent.run(settings, { account, allowTransactionPreparation: true, allowRealmCalls: true })` lets
the agent prepare an unsigned call to a function of a realm the user names, when the wallet
implements `callRealm`. Both flags default to false. There is no realm allowlist: the user
reviews the realm, function and arguments of the unsigned call before signing.

1. The latest message must contain exactly one `gno.land/r/...` path. Code, not the model,
   reads it.
2. `get_realm_info` lists the indexed functions of that path. The function is the one the
   message names (exact case first); none or several names ask which one.
3. Only crossing functions are callable: the first parameter is `cur realm`, and every other
   parameter is named and of type `string`, `address`, `bool`, `int*` or `uint*` (at most 8).
   Other functions are refused, including read-only getters.
4. A tool-free model call copies each value from the message. Code checks it against its type,
   including integer range, and requires that the user wrote the canonical value as a standalone
   token. Integers are base units: no decimal conversion is applied. Missing, reformatted or
   invented values ask for a restatement.
5. `call_realm` checks the realm, function and values against the message again, then the
   wallet builds `{ summary, tx }`. No coins are attached (`send` is empty).

## Realm actions without a path

A request like "vote YES on GovDAO proposal 5" names no realm. When the host passes
`new AIAgent({ ..., realmCatalog })` and the run allows realm calls, the agent proposes a function
instead of asking for a path. The catalog is the host's allow-list: `createRealmCatalog(actions)`
takes entries `{ id, title, description, path, func, params?, keywords?, needs? }` (`params` lists
name, type, a hint and optional `choices` or `preset` per parameter), or implement
`RealmCatalog.find(query)` and `resolve(id)` over a search service or
an on-chain registry. Nothing the model or the index says can add an entry.

1. The fixed router is not changed by the catalog (telling it the catalog's titles was measured to
   break follow-ups). A request it sends to `chat` or `clarification` is looked up in the catalog
   as a fallback, with the same account and permissions as a call, and so is a request it sends to
   `prepare` when the parser finds no transfer or approval to complete (it would only ask what
   asset or recipient: "deposit 5,000,000 into the demo vault"). When nothing fits, or nothing
   verifies, the normal reply or question follows unchanged. A request on the realm-call route that
   names no path is proposed the same way. A request that names a path keeps the flow above and
   ignores the catalog.
2. `find` narrows the catalog (one above 8 entries is cut to the ones sharing keywords, title or
   description words with the request, so give every action keywords in the languages users write).
   Only entries with a keyword in the request (see 3) go on; with none the model is not called at
   all, so a request that names no catalog action costs nothing. A tool-free model call picks at
   most three ids from the rest; ids outside them are dropped.
3. Each pick must then be what the user asked for, by two checks. **Evidence** (code): when the
   entry has `keywords`, at least one must appear in the request, in any case and as a substring
   (Korean has no word breaks); it is applied before the pick, so the model never sees an entry
   the words do not name. A model that matched on a shared token is stopped here:
   "swap 1 GNOT for GNS" shares GNOT with an unwrap of wGNOT but none of its keywords. **Fit**
   (model): one short call per pick, with only that action, its description and its keywords in
   front of the model, asks whether doing it is what the request asks for; an answer it cannot read
   is a no. The keywords are therefore the contract of an entry: a request in words they do not
   cover is dropped, so list the words users write in every language. A pick that fails the fit
   check is dropped, with the diagnostic `rejected` when that leaves nothing.
4. Each remaining pick is checked against the index (`get_realm_info`): exactly one function of
   that name, crossing, supported parameter types and, when the entry declares them, exactly those
   parameters. Others are dropped; with none left nothing is proposed.
5. The agent asks, in text written by code: the entry's title and description, the verified
   signature, the values it will need and "Nothing has been prepared yet". The proposal (the
   user's words, the targets, account and chain) is host-held state for the next turn only: it
   needs the same account, chain, history and `allowRealmCalls`, and is never restored from a
   snapshot or from model text.
6. `yes` (one proposal) or its number (several) selects the target; `no` drops it; anything else
   is a new request. The reply is not classified. The usual path then runs: the function is read
   again and must have the signature that was proposed, values are extracted (the model sees the
   catalog's hints) and each must still be written by the user as a standalone token, and
   `call_realm` is authorized for the confirmed realm and function only. A missing value asks for
   every parameter with its hint and keeps the target; a short reply with the values continues it.

A parameter may declare `choices`: `{ value, aliases? }` entries, such as `YES` with `agree` and
`찬성`, and `NO` with `against` and `반대`. The call can then carry only one of those values, and the
user must have written exactly one choice (its value or an alias, any case); two different ones
are ambiguous and ask again. The model is told the aliases and answers with the value; an alias it
writes is mapped back to the value, and `call_realm` checks the same rule again. The catalog
refuses a value that does not fit its type and a word that names two choices.

**Chains.** An action may name the one it `needs` first, such as the approval a deposit relies on.
A request for the deposit is then proposed as both steps, and only if both check out on chain.
The steps are prepared one at a time: the first on the user's `yes`; once it is prepared the agent
offers the second ("Next step (2/2) ... sign the previous transaction first") and prepares it only
on a new `yes`, using the values from the same request. Nothing says whether the user signed the
first, so the order of signing is theirs. A `no`, or any other message, drops the second step; a
refused first step offers none. A chain has two steps, and the catalog refuses a longer one, a
loop, or a `needs` that points nowhere.

A parameter may carry a `preset`: a value the catalog sets, such as the spender of an approval
that belongs to one realm. The user is not asked for it and the model never sees it; the proposal
says what it is ("Set by this action: spender = g1...") and `call_realm` accepts exactly that
value and no other.

The user sees the exact function before anything is prepared and the unsigned call before signing.
Limits: no coins are attached; the agent never turns a model's guess into a value. A free-form
parameter must be written by the user as a standalone token; a parameter with `choices` can be
written in other words. Once a function is confirmed, a bare `yes` is read as the value of a
parameter whose choices include it. A request the router reads as a lookup or an explanation
never reaches the catalog (for example a Korean "collect my staking rewards" can be read as a
balance question), and the model that picks from the catalog can propose a wrong function (the
user then says `no`; nothing was prepared).

**Large realms.** A model is handed at most 12,000 characters of a tool result, which a realm with
hundreds of functions exceeds (GnoSwap's staker lists 370, about 45,000 characters). The index is
read only by the agent's own code, never by a model, so these reads go through
`run.dispatch(proposal, { forCode: true })`, which lets a source allow a larger result: the Onbloc
source accepts up to 256,000 characters for `get_realm_info` and keeps 12,000 for everything else.
A model's own tool call never carries the flag, so it still gets 12,000 and is refused above it.
What the user is shown of such a read is trimmed to the function in question plus a count of the
rest (`omittedFunctions`). A realm past the ceiling (or 2,000 functions) still cannot be verified,
hence never proposed; `make catalog-check` reads each action the way the agent does and says so.
Not covered: a lookup that has a model read or explain a big realm's function list (for example
"what functions does the staker have?") still runs under the 12,000-character limit, because that
result would reach the model.
`make bench SET=realm` (or `make scenario`, `realm.scenario.ts`) runs these flows against the
sample catalog in both languages; its fake index serves a 370-function staker too.
