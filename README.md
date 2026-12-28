<p align="center">
  <a href="https://bloomwatch.co">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/lockup-dark.svg">
      <img src="assets/lockup-light.svg" alt="BloomWatch" width="360">
    </picture>
  </a>
</p>

# Ask BloomWatch

A chat agent built from scratch: the agent loop, model gateway, tracing, and evals behind Ask in [BloomWatch](https://bloomwatch.co), a site for finding newly funded startups and their open jobs. This repository is a command-line version of it, asking questions through the BloomWatch API.

The story of how it was built, with the choices and dead ends: [the post](https://zacharyzager.com/thoughts/ask-bloomwatch/).

It needs a paid BloomWatch account. There is no data and no sample data here.

```
$ npm run ask -- "Which Series A companies raised in the last 30 days?"
```

## The 10 components

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#10221a', 'primaryTextColor': '#eaf5ee', 'primaryBorderColor': '#5CB95A', 'lineColor': '#5CB95A', 'secondaryColor': '#10221a', 'tertiaryColor': '#10221a', 'edgeLabelBackground': '#10221a'}}}%%
flowchart LR
  you([Your question]) --> auth[1. Sign-in and permissions]
  auth --> chat[2. Chat service]
  chat --> guard[3. Guardrails]
  guard --> loop[5. Agent loop]
  loop <--> gateway[4. Model gateway]
  gateway <--> models[(Hosted model<br/>or 10. self-hosted model)]
  loop <--> tools[6. Tools]
  tools <--> api[(BloomWatch API)]
  loop -.- search[7. Document search]
  loop --> trace[8. Tracing and monitoring]
  evals[9. Evals] --> loop
```

| # | Component | What it does | In this repository |
| --- | --- | --- | --- |
| 1 | Sign-in and permissions | Who is asking, and what they may see | Your API key. The API enforces your plan and limits |
| 2 | Chat service | Saved conversations and streaming answers | No. The command line asks one question at a time |
| 3 | Guardrails | Stays on topic, and treats looked up text as data, never as instructions | `src/answer.ts` |
| 4 | Model gateway | One door to every model, with a backup model and cost tracking | `src/gateway.ts` |
| 5 | Agent loop | The model picks a lookup, reads the result, and repeats | `src/core/loop.ts` |
| 6 | Tools | The lookups themselves | `src/tools.ts` |
| 7 | Document search | Finds the right page in documents | Not built. The data is rows, not documents |
| 8 | Tracing and monitoring | Every step recorded, with time, errors, and cost | `src/trace.ts` (a local file) |
| 9 | Evals | Fixed questions, scored by code | `src/eval.ts`, `src/score.ts` |
| 10 | Self-hosted model | An open model on your own hardware | Point `MODEL_BASE_URL` at it |

## Setup

You need:

1. Node.js 22 or newer.
2. A BloomWatch account on the API plan, and an API key from your account settings. See the [API docs](https://bloomwatch.co/help/api).
3. A model server speaking the common chat completions format, with streaming and tool calls. It can be hosted or on your own machine. Model costs are yours.

```sh
npm ci
cp .env.example .env   # fill in your key and model
npm run ask -- "Any Seed rounds in Austin?"
```

| Setting | Required | Meaning |
| --- | --- | --- |
| `BLOOMWATCH_API_KEY` | Yes | Your BloomWatch API key |
| `MODEL_BASE_URL` | Yes | Address of the model server, up to but not including `/chat/completions` |
| `MODEL` | Yes | Model name, as the server spells it |
| `MODEL_API_KEY` | If the server needs one | Key for the model server |
| `BACKUP_MODEL` | No | Answers when `MODEL` fails before any text is shown. Same server |
| `MODEL_PRICE_IN`, `MODEL_PRICE_OUT` | No | USD per million tokens, for cost tracking |
| `BACKUP_PRICE_IN`, `BACKUP_PRICE_OUT` | No | The same for the backup |
| `ASK_TRACE_FILE` | No | Where traces go, default `ask-traces.jsonl` |
| `BLOOMWATCH_BASE_URL` | No | Default `https://bloomwatch.co` |

Addresses must start with `https://`, except on your own machine.

## Traces

Each question adds one line to the trace file: the question, every model call and lookup, their time, tokens, cost, and errors. Keys are never written.

```sh
npm run ask -- trace 3
```

## Evals

```sh
npm run eval                                   # evals/questions.json
npm run eval -- my-questions.json --only 1,2 --max-cost 0.05
```

Each question lists which lookups must run and what the answer must or must not contain. Code scores it, so no model grades another model. The data behind the API changes daily, so the checks are about behavior (the right lookup with the right inputs), not about which companies come back. An eval run uses model tokens and your daily API rows.

`--max-cost` stops a run only when model prices are set.

## Limits

- The API has no search by job title, industry, or company name, so neither does this tool. The app has all three.
- One question at a time, with no saved conversations.
- Up to 6 lookups per question, 30 seconds per model call, and your plan's API limits.

## Why the loop has no BloomWatch code in it

`src/core/loop.ts` takes three things from outside: a function calling a model, a function running a tool, and a limit. It knows nothing about BloomWatch, any model, or any library. So the same file runs inside the web app, runs here, and can run your own agent with your own tools.

## Tests

```sh
npm test
npm run typecheck
```

The tests use small stand-in servers on your machine, so they need no keys and cost nothing.
