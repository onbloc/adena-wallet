# Language models (`src/llm`)

The `LLM` interface, the hosted OpenAI models (`llm/remote`) and the on-device model (`llm/device`). See also the
[agent](../agent/README.md), which drives an `LLM`, and the [benchmarks](../mock/scenario/BENCHMARK.md) that measure one.

## Local (on-device) models

`adena-ai-llm-poc/llm/device` runs the model on the phone (llama.rn). It is the only entry that
imports React Native and it needs the optional peers `@react-native-ai/llama`, `llama.rn`, `react`,
`react-native` and `react-native-blob-util`. Every other entry stays free of them: `npm run lint`
refuses the import and the build keeps them external. Browser code uses `createLLMRemote`.

```ts
import { createLLM } from 'adena-ai-llm-poc/llm/device';

const llm = createLLM({ kind: 'local' });  // LLMOnDevice; or createLLM({ kind: 'remote', apiKey, fetch })
await llm.load();                          // local only: downloads the model on first use, then loads it
const agent = new AIAgent({ llm, harness, wallet, onAction, session });
```

- **Model:** Qwen3.5-2B, Q4_K_M (`DEFAULT_MODEL_ID`) with an 8192-token context
  (`DEFAULT_CONTEXT_PARAMS`); `modelId` and `contextParams` override them. It is the model, and the
  context size, that [the kept benchmark results](../../benchmarks/README.md) describe.
- **Lifecycle:** `status` (`idle`, `downloading`, `loading`, `unloading`, `ready`, `error`; a failure
  is reported there, `load()` does not throw), `unload()`, `remove()` (delete the file),
  `runtimeInfo()` (GPU and backend), and the `useLlm(llm)` React hook. Make one `LLMOnDevice` per
  app: each loaded model holds its memory.
- **llama.rn corrections the library applies:** structured output (the request classification and
  every proposal) uses a plain JSON-schema grammar, because with the Jinja grammar a reasoning
  model writes a long `<think>` block first and classification fails with `AGENT_INTENT_INVALID`
  (`jsonGrammar.ts`); and a step is completed before its tool calls are streamed, because the
  native callback can publish a tool call before its arguments are complete, so text arrives in one
  piece when tools are on (`toolCalls.ts`).
- **Web APIs:** React Native lacks `structuredClone`, `TextEncoderStream` and `TextDecoderStream`,
  which the AI SDK needs. The host polyfills them before loading the library (for example with
  `@ungap/structured-clone` and `@stardazed/streams-text-encoding` through `polyfillGlobal`).
- **Build:** llama.rn is a native module, so Expo Go does not work; use a development build.

What is verified here, and what is not. The device module is covered by unit tests with the native
modules mocked, and the build keeps it apart from the rest. It has not been run on a phone from this
repository: the playground app that did so was removed. The benchmark numbers (`make gate`) come
from llama-server on a Mac with the same model and context size, not from llama.rn, whose grammar
handling and speed differ. A request makes several model calls (the classification, the parser, the
answer; a catalog request adds a pick and a fit check per candidate), which is slow on a phone.
Check on the target phones before relying on it:

1. `load()` reaches `ready`; a second `load()` after `unload()` works; the app survives a background
   and foreground cycle.
2. "Send 1 GNOT to <a contact>" is classified without `AGENT_INTENT_INVALID` and prepares exactly one
   unsigned transaction.
3. Time one lookup, one transfer and one catalog proposal ("vote YES on GovDAO proposal 5" with a
   catalog) from the first token to the answer; a catalog proposal is the longest.
4. Run the same requests with `kind: 'remote'` and compare the outcomes, not only the timings.

## Hosted models

`createLLMRemote({ apiKey, model })` runs any model of `src/llm/remote/openaiModels.json`; `model`
defaults to `gpt-6-luna` (`DEFAULT_REMOTE_MODEL`). A model ID, alias (`gpt-5.6`) or dated snapshot
(`gpt-5.4-2026-03-05`) is accepted. `OPENAI_MODELS` lists the catalog, e.g. for a model picker.

```ts
const llm = createLLMRemote({ apiKey, model: 'gpt-6.1-terra' });
```

The catalog holds the text models: names, status (`deprecated` models carry their shutdown date),
access (`restricted` ones need an approved organization), context window, output limit,
reasoning efforts and features. `unsupported` lists the models that cannot run the agent and why,
and `excluded` the rest of OpenAI's catalog (image, audio, embedding, moderation, shut down). The agent
streams, constrains classification with a JSON schema and calls tools, so a model needs all three:
`gpt-5.5-pro`, `o3-pro` (no streaming), `gpt-5.4-pro` and `gpt-5.2-pro` (no structured outputs) are
refused with that reason, as is any ID the catalog does not list. A new OpenAI model works after
it is added to the file; the sources and retrieval date are in its header.

Each model is called with what it accepts. The API answers 400 to an unsupported reasoning effort
or sampling parameter, so the call is fitted to the catalog entry:

- `reasoning: 'none'` becomes the lowest effort of a model that cannot turn reasoning off
  (`gpt-6.2-*`, `gpt-6-astra`, `gpt-6.1-sol`, `gpt-5`, ...). Unset or `provider-default` sends no effort.
- Temperature and top-p are sent only while the model does not reason (effort `none`, or no
  reasoning model at all). `gpt-4o`, `gpt-4.1` and `chat-latest` take no effort.
- `maxOutputTokens` above the model's output limit throws `RangeError` before any request.
- `contextTokens` defaults to the model window capped at 128,000 and may be raised to the window
  (`RangeError` above it).

Efforts for `gpt-6-cyber` and `gpt-5.6-cyber` are not published; the file lists the subset
every documented reasoning family accepts.

## Metrics

- **TTFT**: start of classification -> first visible answer or tool event for wallet requests.
- **tok/s**: decode speed for single-stage generation. Omitted for classified wallet requests
  because their multiple model phases do not have one comparable decode interval. Their total
  time and output-token count include classification.
- Provider warnings (e.g. unsupported options) are shown under the output.
- Memory / thermal are not measured; use Xcode Instruments.

## Notes

- Caller and tool-loop cancellation signals are combined: either can stop generation, including
  before the first provider call. A loop cannot replace or disable the caller's cancellation.
