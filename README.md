# Agent-as-a-Backend

The ultimate no-code AI tool: replace your backend with an LLM, questionable life choices, and a lot of confidence.

Built for people who want to ship fast, prototype faster, and burn tokens even faster. Avoid AI shitty code by removing the code altogether. Focus on your prompt, not your project structure.

Agent as a Backend is a CLI tool that turns a prompt into a working web application in real time, without generating traditional scaffolding. Instead of creating a static project, an LLM agent acts as the backend and handles each HTTP request through internal tools.

## Considerations

- This is not production-ready, and I genuinely hope it never becomes production-ready.
- Grab a coffee between page loads.
- Determinism-free!!
- It works whenever the model you picked feels like cooperating.

## What this project does

- Starts an app from a natural-language description.
- Keeps persistent state in SQLite.
- Serves web routes and API endpoints dynamically at runtime.
- Uses a task-based model router (bootstrap/runtime) with fallback.

## How it works (short)

1. Bootstrap: the agent initializes workspace, state, and base contracts.
2. Runtime: each request is classified and routed to the appropriate model profile.
3. Tools: the agent uses tools to read/write state, run SQL operations, and build HTTP responses.

## Quick start

```bash
bun src/index.ts "You are a notes app" --router-config router.config.example.json --verbose
```

## Disclaimer

This project was created by AI (of course).
I take zero responsibility for the codebase chaos, questionable abstractions, or any emotional damage caused by this repo.