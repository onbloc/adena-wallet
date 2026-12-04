.DEFAULT_GOAL := help
.PHONY: help init test scenario scenario-remote bench router gate catalog-check chat remote

# `read -s` below is bash.
SHELL := bash

PORT   ?= 8089
MODEL  ?= bartowski/Qwen_Qwen3.5-2B-GGUF:Q4_K_M
ARGS   ?=
PROMPT ?=

# Runs a command with llama-server up: reuses a running one, else starts and stops its own.
WITH_SERVER := PORT=$(PORT) MODEL=$(MODEL) src/mock/cli/with-server.sh
URL         := http://127.0.0.1:$(PORT)/v1
CHAT        := bun src/mock/cli/chat.ts $(if $(PROMPT),--prompt "$$PROMPT") $(ARGS)
ROUTER      := bun src/mock/cli/router.ts $(ARGS)
GATE        := bun src/mock/cli/gate.ts $(if $(ONLY),--only "$$ONLY") $(if $(UPDATE),--update) $(ARGS)
BENCH       := bun src/mock/cli/bench.ts $(if $(SET),--set "$$SET") $(if $(RUNS),--runs "$$RUNS") $(if $(OUT),--out "$$OUT") $(if $(BASELINE),--baseline "$$BASELINE") $(if $(PROMPT),--prompt "$$PROMPT") $(ARGS)

# The OpenAI key is typed at a hidden prompt and lives only in the environment of this command:
# never in a file or an argument. An already exported OPENAI_API_KEY is used as is.
ASK_KEY := [ -n "$$OPENAI_API_KEY" ] || { [ -t 0 ] || { echo "set OPENAI_API_KEY or run from a terminal" >&2; exit 1; }; read -rsp "OpenAI API key (hidden, not saved): " OPENAI_API_KEY; echo >&2; [ -n "$$OPENAI_API_KEY" ] || { echo "no key entered" >&2; exit 1; }; export OPENAI_API_KEY; }

help: ## Show targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-15s %s\n", $$1, $$2}'

init: ## Install npm packages, plus bun and llama.cpp (brew) if missing
	npm install
	@command -v bun >/dev/null || brew install bun
	@command -v llama-server >/dev/null || brew install llama.cpp

test: ## Typecheck + lint + all jest tests (mock model, no LLM)
	npm run typecheck
	npm run lint
	npm test

scenario: ## Run the plain-language -> transaction scenarios against the local model (slow; not part of make test)
	$(WITH_SERVER) env -u SCENARIO_REMOTE SCENARIO_URL=$(URL) npm run scenario

scenario-remote: ## Same scenarios on the hosted OpenAI model (costs money). Env: OPENAI_API_KEY
	@test -n "$$OPENAI_API_KEY" || { echo "set OPENAI_API_KEY" >&2; exit 1; }
	SCENARIO_REMOTE=1 npm run scenario

bench: ## Benchmark: scenarios or one prompt run many times; `make bench remote` uses OpenAI. Vars: SET=all|en|ko|typo|args|route|reads|follow|fix|realm|chain|para|held|repeat RUNS=N OUT=file.json BASELINE=file.json PROMPT="..." ARGS="--temperature 0.7"
ifeq ($(filter remote,$(MAKECMDGOALS)),remote)
	@$(ASK_KEY); $(BENCH) --remote
else
	$(WITH_SERVER) $(BENCH) --url $(URL)
endif

router: ## Router regression set: one classification per case, exits 1 on a regression; `make router remote` uses OpenAI
ifeq ($(filter remote,$(MAKECMDGOALS)),remote)
	@$(ASK_KEY); $(ROUTER) --remote
else
	$(WITH_SERVER) $(ROUTER) --url $(URL)
endif

gate: ## Router + scenario sets in one run, each compared with this model's kept baseline (benchmarks/<model>/); exits 1 on a regression. `make gate remote` uses OpenAI; UPDATE=1 keeps the run as the baseline; ONLY=router,route
ifeq ($(filter remote,$(MAKECMDGOALS)),remote)
	@$(ASK_KEY); $(GATE) --remote
else
	$(WITH_SERVER) $(GATE) --url $(URL)
endif

catalog-check: ## Check the sample realm catalog against the live index (network, read-only): exits 1 when a signature drifted
	bun src/mock/cli/catalog-check.ts

chat: ## Chat with the local model; `make chat remote` uses OpenAI (key asked at a hidden prompt). Vars: PROMPT="..." asks once; ARGS="--onbloc" adds the wallet
ifeq ($(filter remote,$(MAKECMDGOALS)),remote)
	@$(ASK_KEY); $(CHAT) --remote
else
	$(WITH_SERVER) $(CHAT) --url $(URL)
endif

# `remote` is only an argument of `chat`, `bench`, `router` and `gate`.
remote:
	@$(if $(filter chat bench router gate,$(MAKECMDGOALS)),:,echo "use: make chat remote, make bench remote, make router remote, make gate remote" >&2; exit 1)
