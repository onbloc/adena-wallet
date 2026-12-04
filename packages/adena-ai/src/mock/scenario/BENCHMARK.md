# Benchmark

`make bench` runs the scenarios (or one prompt) many times and reports pass rates, how often the
right tool was chosen and its arguments filled in, and the time of every model call. Each run is a
fresh conversation on the fake Onbloc reads, with the mock wallet of the scenarios (10 GNOT,
250 GNS, contact `carol`). The generation settings are fixed (max 512 output tokens, no
reasoning) so results compare across runs and builds. `make bench remote` runs the same on the
hosted OpenAI model and is billed by OpenAI. Remote models that cannot disable reasoning and
accept temperature sampling are rejected before any model call.

```bash
make bench                                  # every scenario (English and Korean) once, temperature 0
make bench SET=repeat                       # the six hard English cases x10, sampled at temperature 0.7
make bench SET=follow RUNS=5 ARGS="--temperature 0.7"   # both languages' follow-ups, sampled
make bench PROMPT="Send half to carol"      # one prompt (any language) x10, counting the distinct outcomes
make bench SET=realm                        # realm actions proposed from the sample catalog, confirmed, prepared
make bench SET=chain                        # an approval then a deposit, one confirmation per step
make bench SET=route ARGS="--catalog"       # another set with the catalog offered, to see whether it disturbs routing
make bench remote SET=repeat                # hosted model
```

`SET` is `en`, `ko`, `all` (default), `typo`, `args`, `route`, `reads`, `follow`, `fix`, `realm`, `chain`, `para`, `held` or `repeat`.
`all` includes the base and extra safety scenarios; `en` and `ko` select only the base cases.
Catalog-dependent and paraphrase sets remain separate: select `realm`, `chain`, `para` or `held`.
Argument accuracy includes wallet-rejected calls as failures when the right tool was selected.
`RUNS` is 1-1000 (default 10 for `repeat` and `PROMPT`, else 1). At temperature 0 a repeat only
repeats itself, so only `repeat` samples by default; other sets can via `ARGS="--temperature T"`.
The agent's structured calls (routing, selection, argument extraction) always run at temperature 0:
a temperature only reaches free-form answers and read-tool loops.
Ctrl-C finishes and counts the current conversation, then prints the report; a second Ctrl-C
terminates immediately. Pass rates on a handful of
scenarios are observations, not a guarantee of model accuracy. The kept results and how they were
made are in [`benchmarks/README.md`](../../../benchmarks/README.md).

**Keeping and comparing results.** `make bench SET=route OUT=file.json` keeps a scenario set's
result (per scenario: runs, passes and the failure reasons, with the model and settings), and
`BASELINE=file.json` compares a run with a kept one: a scenario whose pass rate fell is a
`REGRESSION` and the command exits 1; improvements, new failing scenarios and removed ones are
listed; `--tolerance X` (via `ARGS`) lets a small drop in a sampled run pass as noise. A baseline
from another model or other settings is flagged, since it is then another measurement.
`make router ARGS="--out file.json"` keeps every router case's route the same way.

**The gate.** `make gate` runs the router set and the scenario sets `route`, `args`, `follow`, `reads`,
`realm`, `chain`, `para` and `held` in one run (`ONLY=router,route` for a subset) and compares each with the kept
baseline of the model it ran on, in `benchmarks/<model>/` (`local-qwen`, `openai-gpt-6-luna`, ...).
It prints only what failed and what changed, ends with one line per target, and exits 1 when
something that passed in the baseline no longer does. A router case is judged against its own
model's baseline: a case that already failed there is that model's known failure and is not gated
(the `known` marks of `routerCases.ts` apply only while a model has no baseline). A model with no
baseline yet is reported, not gated; `UPDATE=1` keeps the run as its baseline and rewrites the
files of the targets run, so run it only after a result you accept.

```bash
make gate                       # local model against benchmarks/local-qwen
make gate remote                # hosted model against benchmarks/openai-<model> (billed by OpenAI)
make gate remote UPDATE=1       # first run on the hosted model, or after a change you accept
make gate ONLY=router,realm     # a subset
```

**Paraphrase sets.** The other sets were written once and fixed from, which tunes the model's
prompts to those exact sentences. `para` and `held` say the same thirteen intents (balances, a
transfer and an approval, history, a concept, small talk, a swap that is not offered, a swap handed
to the host's swap screen, and three catalog actions) in other words: at least three phrasings per intent and language in `para`, three in `held`. `para` is the
set to look at and fix from. `held` is held out: its scenarios are **blind**, so a failure is shown
as `FAIL held: <intent> #n  (blind: details withheld)` with no prompt, answer or reason, and its
phrasings must not be read while tuning (a test keeps them out of every other set). Run it to
learn whether a fix generalized, not to find what to fix; a held failure is followed up by writing
new phrasings of that intent into `para`, never by moving a held one. Both run with the sample
catalog, as in production. They are variants of one author's phrasing, not of real users', so they
check over-fitting and say nothing certain about accuracy.

The kept local baselines show why: `para`, which was fixed from, passes 100 of 106, and `held` 64 of 78.

**Workflow for a change.** Iterate on the local model (free): `make bench SET=para` and the sets the
change touches, then `make gate` before handing over. A change to code that decides the same way
whatever the model (validation, authorization, state) carries over as it is. A change to a prompt
does not: the hosted model has other weaknesses (in the kept baselines `chain` passes 4 of 4
locally and 2 of 4 hosted, `held` 64 of 78 locally and 72 of 78 hosted). After such a change run
`make gate remote` against the hosted model's own baseline; `UPDATE=1` on the first run, and again
after a result you accept.

## Router regression set

The router (the classification call that opens every turn) is what the rest of the agent stands
on, and a change to its prompt moves unrelated cases: telling it the realm catalog's titles
dropped the follow-up scenarios from 16/16 to 10/16. `make router` pins it. Each case in
`src/mock/scenario/routerCases.ts` (English with a Korean twin, 43 pairs: concepts, small talk,
unsupported actions, balance and other reads, transfers and approvals, follow-ups with history,
realm calls and catalog actions) is one classification call with no tools and no wallet, so the
whole set takes about 30 seconds on the local model. A case names the routes that are acceptable
(for a read, also what it asks for: `lookup:balance` or `lookup:other`). Any other route is a
regression and the command exits 1. A case the default local model gets wrong today carries a
`known` reason: it is reported but not gated, and when it starts to pass the report says to remove
the mark. Run it before and after any change to `CLASSIFIER_PROMPT` or to what reaches it.
