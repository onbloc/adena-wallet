.DEFAULT_GOAL := help
.PHONY: help init test scenario scenario-remote chat remote

PORT   ?= 8089
MODEL  ?= bartowski/Qwen_Qwen3.5-2B-GGUF:Q4_K_M
ARGS   ?=
PROMPT ?=

# Runs a command with llama-server up: reuses a running one, else starts and stops its own.
WITH_SERVER := PORT=$(PORT) MODEL=$(MODEL) src/mock/cli/with-server.sh
URL         := http://127.0.0.1:$(PORT)/v1
CHAT        := bun src/mock/cli/chat.ts $(if $(PROMPT),--prompt "$$PROMPT") $(ARGS)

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

chat: ## Chat with the local model; `make chat remote` uses OpenAI (OPENAI_API_KEY). Vars: PROMPT="..." asks once; ARGS="--onbloc" adds the wallet
ifeq ($(filter remote,$(MAKECMDGOALS)),remote)
	@test -n "$$OPENAI_API_KEY" || { echo "set OPENAI_API_KEY" >&2; exit 1; }
	$(CHAT) --remote
else
	$(WITH_SERVER) $(CHAT) --url $(URL)
endif

# `remote` is only an argument of `chat`.
remote:
	@$(if $(filter chat,$(MAKECMDGOALS)),:,echo "use: make chat remote" >&2; exit 1)
