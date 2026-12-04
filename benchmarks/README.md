# Kept benchmark results

One directory per model: the baselines `make gate` compares a run with (see "The gate" in the
[benchmark docs](../src/mock/scenario/BENCHMARK.md#benchmark)). A file is one set's result: per scenario its runs, passes and
failure reasons, with the model and settings; `router.json` has one route per router case. A baseline
from another model or other settings is flagged by the comparison, since it is another measurement.

## What is here

| Directory | Model | Run on | Written by |
|---|---|---|---|
| `local-qwen/` | Qwen3.5-2B Q4_K_M through llama-server on a Mac, 8192-token context | 2026-12-02 (`all`), 2026-12-03 (the rest); last committed with 73381fd | `make gate UPDATE=1` |
| `openai-gpt-6-luna/` | hosted `gpt-6-luna` | 2026-12-04, at 6233e79 | `make gate remote UPDATE=1` |

Passing scenarios of each file (a set of N scenarios counts both languages):

| Set | `local-qwen` | `openai-gpt-6-luna` |
|---|---|---|
| `router` (cases) | 89/92 | 89/92 |
| `route` | 48/48 | 67/68 |
| `follow` | 16/16 | 17/20 |
| `reads` | 12/12 | 12/12 |
| `realm` | 18/18 | 18/18 |
| `chain` | 4/4 | 2/4 |
| `para` | 100/106 | 104/106 |
| `held` (blind) | 64/78 | 72/78 |
| `all` | 32/32 | not kept |

## Read these before comparing

- **The local baselines are older than the scenarios.** They were kept before the swap hand-off edges,
  the capability list, the token-completion and the lowercase/alias scenarios were added, so `route`
  has 48 scenarios there and 68 in the hosted file, and `follow` 16 and 20. Run `make gate` locally and
  the scenarios without a baseline are listed as new (a new failing scenario is shown, it does not fail
  the gate). Refresh them with `make gate UPDATE=1` after a result you accept.
- **`args` has no baseline yet.** `gate` runs it now (it holds the lowercase `gnot` and the Korean `그노트`
  scenarios, and the base-unit `ugnot` amount); its first hosted run, 34/36 on 6233e79, had only the
  `ugnot` pair failing, a stale expectation since corrected. Keep it with `make gate remote ONLY=args UPDATE=1`.
- **Each scenario ran once** (`RUNS=1`, temperature 0), and the hosted model varies from run to run:
  the router cases that fail change between runs (`explain a difference`, `ko: explain a term`, `again`),
  so a difference of one or two scenarios is noise, not a regression.
- **`held` shows how many failed, never why.** Its scenarios are blind: the files keep the names and the
  counts, and the phrasings must not be read to tune a fix (see "Paraphrase sets" in the [benchmark docs](../src/mock/scenario/BENCHMARK.md)).
- **Two models, two weaknesses.** What passes on one can fail on the other (`chain` 4/4 locally, 2/4
  hosted), and a change to a prompt is not covered by the local run alone: run `make gate remote` too.
- **The numbers are on one author's phrasings.** They check over-fitting and regressions; they do not
  say how real users would fare.
