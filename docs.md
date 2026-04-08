# AgentAsABackend — Complete Technical Specification

> **Version:** 1.0.0-draft
> **Stack:** TypeScript · Node.js · OpenAI-compatible API
> **Concept:** A CLI that converts a natural language prompt into a live full-stack web application, where the LLM model *is* the application.

***

## 1. Overview

AgentAsABackend is a command-line tool that accepts a prompt describing a web application and spins up an LLM agent that acts as that application in real time. The agent does not generate source code or scaffolding: it reasons about each incoming HTTP request and builds the response on the fly using a set of tools.

### 1.1 Design Principles

1. **The agent IS the app.** It does not generate code, it does not create application files. It reasons and responds directly to each request.
2. **Zero configuration for the user.** The user only provides a prompt. The agent chooses the port, workspace name, state structure, and route architecture.
3. **Full-stack.** The agent serves both the frontend (HTML/CSS/JS generated on the fly) and the backend (JSON APIs under `/api/*`).
4. **Stateful.** The agent maintains persistent state on disk between requests and between process restarts.
5. **Notes for reasoning, never as cache.** The agent can write considerations to Markdown files, but never uses them to store predefined responses.
6. **Portable.** `agent-as-a-backend` is a global system tool. The apps it creates live in `~/.agent-as-a-backend/{workspace}/`, completely separate from the project.

***

## 2. User Interface (CLI)

### 2.1 Installation

```bash
npm install -g agent-as-a-backend
```

This registers the `agent-as-a-backend` binary in the system PATH.

### 2.2 Usage

```bash
agent-as-a-backend [options] "<prompt>"
```
or
```bash
npx agent-as-a-backend [options] "<path-to-prompt-file>"
```

**Positional arguments:**

| Argument | Description |
|----------|-------------|
| `<prompt>` | Natural language description of the app to create. Required. |
| `<path-to-prompt-file>` | Path to a text file containing the prompt. Alternative to passing the prompt directly. |

**Options:**

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--model <name>` | string | `gpt-4o` | Base default model for router profile fallbacks. |
| `--router-config <path>` | string | *(none)* | Optional JSON file with profiles/policy/options for router. |
| `--cheap-model <name>` | string | fallback chain | Alias for cheap profile model used by router. |
| `--planning-model <name>` | string | fallback chain | Alias for planning profile model used by router. |
| `--docs-model <name>` | string | fallback chain | Alias for docs profile model used by router. |
| `--coding-model <name>` | string | fallback chain | Alias for coding/schema profile model used by router. |
| `--triage-model <name>` | string | fallback chain | Alias for triage classifier/profile model used by router. |
| `--base-url <url>` | string | `https://api.openai.com/v1` | Base URL of the OpenAI-compatible API. Allows using Ollama, LM Studio, etc. |
| `--api-key <key>` | string | `$OPENAI_API_KEY` | API key. Reads from environment variable by default. |
| `--workspace <name>` | string | *(agent chooses)* | Forces the workspace name in `~/.agent-as-a-backend/`. Useful to resume an existing app. |
| `--max-tool-calls <n>` | number | `40` | Limit of tool calls per request before responding 500. |
| `--max-bootstrap-calls <n>` | number | `20` | Limit of tool calls during bootstrap. |
| `--timeout <ms>` | number | `30000` | Timeout per request in milliseconds. |
| `--verbose` | boolean | `false` | Prints agent reasoning and all tool calls to stderr. |
| `--version` | — | — | Prints the version and exits. |

### 2.3 Usage Examples

```bash
# Notes app with authentication
agent-as-a-backend "you are a notes web app. allow login and let users create, view, and delete notes"

# Simple e-commerce with local model
agent-as-a-backend --base-url http://localhost:11434/v1 --model llama3.1 \
  "you are an online second-hand bookstore"

# Router-based selection by task class
agent-as-a-backend --cheap-model gpt-4o-mini --planning-model gpt-5.4 \
  "you are a notes app with auth"

# Resume an existing app (workspace already exists in ~/.agent-as-a-backend/notes-app)
agent-as-a-backend --workspace notes-app "you are a notes web app with login"

# With verbose to see reasoning
agent-as-a-backend --verbose "you are a web calculator with operation history"

# Use a prompt from a file
agent-as-a-backend "./notes-app.txt"
```

### 2.4 Environment Variables

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | Default API key if `--api-key` is not passed. |
| `AGENT_AS_A_BACKEND_BASE_URL` | Default base URL if `--base-url` is not passed. |
| `AGENT_AS_A_BACKEND_MODEL` | Base default model if `--model` is not passed. Used for router fallback resolution. |
| `AGENT_AS_A_BACKEND_ROUTER_CONFIG` | Path to router JSON config when `--router-config` is not passed. |
| `AGENT_AS_A_BACKEND_CHEAP_MODEL` | Router cheap model alias (fallback layer). |
| `AGENT_AS_A_BACKEND_PLANNING_MODEL` | Router planning model alias (fallback layer). |
| `AGENT_AS_A_BACKEND_DOCS_MODEL` | Router docs model alias (fallback layer). |
| `AGENT_AS_A_BACKEND_CODING_MODEL` | Router coding model alias (fallback layer). |
| `AGENT_AS_A_BACKEND_TRIAGE_MODEL` | Router triage model alias (fallback layer). |
| `AGENT_AS_A_BACKEND_HOME` | Root directory for workspaces. Default: `~/.agent-as-a-backend`. |

### 2.5 Router Config File (Optional)

Use `--router-config <path>` with a JSON file containing model profiles, policy, and optional model aliases.

```json
{
  "profiles": [
    {
      "id": "cheap",
      "label": "Cheap fast model",
      "provider": "openai-compatible",
      "model": "gpt-4o-mini",
      "baseUrl": "https://api.openai.com/v1",
      "supportsTools": true,
      "costTier": "cheap",
      "strengths": ["routing", "html"]
    },
    {
      "id": "planner",
      "label": "Strong planner",
      "provider": "openai-compatible",
      "model": "gpt-5.4",
      "baseUrl": "https://api.openai.com/v1",
      "supportsTools": true,
      "costTier": "premium",
      "strengths": ["planning", "reasoning", "code"]
    }
  ],
  "policy": {
    "defaultProfileId": "cheap",
    "taskToProfile": {
      "bootstrap-planning": "planner",
      "runtime-simple": "cheap",
      "runtime-auth": "planner"
    },
    "escalationChains": {
      "runtime-simple": ["cheap", "planner"]
    }
  },
  "options": {
    "cheapModel": "gpt-4o-mini",
    "planningModel": "gpt-5.4"
  }
}
```

**Precedence for model aliases/router options:**
1. CLI flag
2. Router config file (`options`)
3. Environment variable
4. Fallback to `model`

***

## 3. Project Structure (Repository)

```
agent-as-a-backend/
├── package.json
├── tsconfig.json
├── .eslintrc.json
├── src/
│   ├── index.ts            ← Entry point: parses args, orchestrates bootstrap
│   ├── cli.ts              ← Argument parsing with node:util parseArgs
│   ├── bootstrap.ts        ← Bootstrap phase: runs the agent until start_server()
│   ├── server.ts           ← HTTP gateway: serializes requests, returns responses
│   ├── agent.ts            ← Agent loop: builds messages, executes tool calls
│   ├── tools/
│   │   ├── index.ts        ← Exports the tools registry according to phase
│   │   ├── bootstrap.ts    ← Tools exclusive to the bootstrap phase
│   │   ├── runtime.ts      ← Tools available during request handling
│   │   └── shared.ts       ← Tools available in both phases (log, write_note)
│   ├── state.ts            ← State store: SQLite-backed key/value + SQL helpers
│   ├── prompts.ts          ← Base system prompt construction
│   ├── model-router.ts     ← Task-to-model routing, loading profiles/policy, escalation
│   ├── task-classifier.ts  ← Deterministic runtime task classification rules
│   ├── policies.ts         ← Declarative routing policy resolver
│   ├── providers.ts        ← OpenAI client creation per profile/decision
│   ├── metrics.ts          ← NDJSON inference metrics writer
│   └── types.ts            ← Shared TypeScript types
├── bin/
│   └── agent-as-a-backend.js        ← Shebang wrapper for the CLI binary
└── dist/                   ← TypeScript compilation output
```

### 3.1 Runtime Working Directory

Apps do NOT live in the repository. They live in:

```
~/.agent-as-a-backend/                    ← AGENT_AS_A_BACKEND_HOME
└── {workspace-name}/            ← created by init_workspace()
    ├── state.db                 ← persisted SQLite database
    └── notes/
        ├── setup.md             ← bootstrap considerations
        └── runtime.md           ← considerations during operation
```

***

## 4. System Architecture

### 4.1 Phase Diagram

```
agent-as-a-backend "<prompt>"
       │
       ▼
┌─────────────────────────────────────────────────────────┐
│                    PHASE 1: BOOTSTRAP                   │
│                                                         │
│  BootstrapOrchestrator                                  │
│  ─────────────────────                                  │
│  1. Builds base system prompt (see §6)                  │
│  2. Adds the user's prompt                              │
│  3. Runs Agent Loop with Bootstrap Tools                │
│  4. The agent calls tools to prepare itself:            │
│     find_free_port → init_workspace → load_state →      │
│     [db_execute/db_schema + write_note] → start_server  │
│  5. start_server() terminates the loop and starts       │
│     the server                                          │
│                                                         │
│  If start_server() is not called within N calls →      │
│  error and exit(1)                                      │
└──────────────────────────┬──────────────────────────────┘
                           │ start_server(port) invoked
                           ▼
┌─────────────────────────────────────────────────────────┐
│                    HTTP GATEWAY                         │
│                                                         │
│  node:http server listening on the port chosen          │
│  by the agent                                           │
│                                                         │
│  For each incoming request:                             │
│  1. Serializes the request as RequestContext            │
│  2. Invokes RuntimeOrchestrator(context)                │
│  3. Waits for the agent to call set_response()          │
│  4. If timeout → responds 504                           │
│  5. If max tool calls → responds 500                    │
│  6. Sends the HTTP response to the client               │
└──────────────────────────┬──────────────────────────────┘
                           │ for each request
                           ▼
┌─────────────────────────────────────────────────────────┐
│                 PHASE 2: RUNTIME LOOP                   │
│                                                         │
│  RuntimeOrchestrator(requestContext)                    │
│  ──────────────────────────────────                     │
│  1. Builds messages: [system] + [user: HTTP request]    │
│  2. Runs Agent Loop with Runtime Tools                  │
│  3. The agent reasons and calls tools:                  │
│     read_state / db_query / verify_token /              │
│     hash_password / ... / set_response()                │
│  4. set_response() resolves the gateway Promise         │
└─────────────────────────────────────────────────────────┘
```

### 4.2 Agent Loop (Common to Both Phases)

The agent loop is a generic function that:

1. Sends the current message array to the LLM with the available tools.
2. If the response contains `tool_calls`:
   a. For each tool call, executes the corresponding handler.
   b. Adds the result as a `role: "tool"` message to the array.
   c. If any tool call triggers the termination condition (e.g., `set_response`, `start_server`), stops the loop and returns.
   d. If `maxToolCalls` is reached, throws a controlled error.
   e. Returns to step 1 with the updated array.
3. If the response is a text message without tool calls, it is treated as a protocol error (the agent must always end with a terminal tool call).

```typescript
// Loop pseudocode
async function agentLoop(
  messages: Message[],
  tools: ToolDefinition[],
  handlers: ToolHandlers,
  terminalTools: string[],
  maxCalls: number
): Promise<ToolCallResult> {
  let callCount = 0;

  while (callCount < maxCalls) {
    const response = await llm.chat(messages, tools);

    if (!response.toolCalls?.length) {
      throw new AgentProtocolError("Agent did not call any tool");
    }

    for (const call of response.toolCalls) {
      callCount++;
      const result = await handlers[call.name](call.args);
      messages.push(toolResultMessage(call.id, result));

      if (terminalTools.includes(call.name)) {
        return { terminalTool: call.name, result };
      }
    }

    messages.push(assistantMessage(response));
  }

  throw new MaxToolCallsError(maxCalls);
}
```

### 4.3 Model Routing Layer

Before each LLM invocation, the system resolves a model profile based on task class.

Routing pipeline:
1. Build task classification input (phase + request metadata).
2. Classify task with deterministic rules (`task-classifier.ts`).
3. Resolve profile/model/call budget via policy (`policies.ts`).
4. Build provider client for that decision (`providers.ts`).
5. Invoke generic `agentLoop` with resolved model and budget.

Router is always active for both bootstrap and runtime. If no specific profile/model is configured for a task class, resolution falls back to `model`.

Escalation is attempted only for controlled failures:
- `MaxToolCallsError`
- `TimeoutError`
- `AgentProtocolError`
- repeated failures for same `method + path` in a short window

Each inference attempt writes a metric event to `{workspace}/inference-metrics.ndjson`.

### 4.4 Deterministic Runtime Classification Rules

Initial deterministic rules (no classifier model required):
- Non-`/api` + `Accept: text/html` → `runtime-html`
- `GET /api/*` without body → `runtime-api`
- `POST /api/auth/*` → `runtime-auth`
- `POST|PUT|PATCH|DELETE /api/*` → `runtime-api`
- Path/body containing `migrate|schema|table|index|column` → `runtime-schema`
- Path/body containing docs/contracts hints → `runtime-docs-update`
- Body > 20KB → `runtime-complex`

***

## 5. Tools

### 5.1 Bootstrap Tools

Primary tools for the bootstrap phase. Most are bootstrap-only; `db_execute` and `db_schema` are also available at runtime.

***

#### `find_free_port`

Finds an available TCP port on the system.

**Arguments:** none

**Returns:** `{ port: number }`

**Implementation:** Attempts to open a temporary TCP server on random ports between 3000 and 9999 until one is found that is not in use.

**Error behavior:** Retries up to 20 times before throwing `NoFreePortError`.

***

#### `init_workspace`

Creates the app's working directory at `~/.agent-as-a-backend/{name}/`.

**Arguments:**
```typescript
{
  name: string  // Workspace name. Must be a slug: lowercase, no spaces, no special characters.
                // Example: "notes-app", "bookstore", "todo-list"
}
```

**Returns:**
```typescript
{
  path: string,             // Absolute workspace path: /home/user/.agent-as-a-backend/notes-app
  already_existed: boolean  // true if the workspace already existed (resumed app)
}
```

**Implementation:**
- Creates `{AGENT_AS_A_BACKEND_HOME}/{name}/` and `{AGENT_AS_A_BACKEND_HOME}/{name}/notes/` with `fs.mkdirSync(..., { recursive: true })`.
- If it already existed, reports it with `already_existed: true` so the agent knows it may have previous state.
- Validates the name with `/^[a-z0-9-]+$/`. If invalid, returns a descriptive error.

***

#### `load_state`

Initializes and loads persisted state from `{workspace}/state.db`.

**Arguments:** none (uses the already initialized workspace)

**Returns:**
```typescript
{
  loaded: boolean,     // false if the SQLite DB had no previous state (first time)
  key_count: number    // number of keys loaded
}
```

**Precondition:** `init_workspace` must have been called first. If not, returns an error.

***

#### `db_execute`

Runs a write/schema SQL statement against the workspace SQLite database during bootstrap.

**Arguments:**
```typescript
{
  sql: string,        // CREATE/ALTER/INSERT/UPDATE/DELETE...
  params?: unknown[]  // Positional parameters for prepared statement
}
```

**Returns:**
```typescript
{
  ok: true,
  changes: number,
  last_insert_rowid: number | null
}
```

**Usage in bootstrap:** Create and evolve the initial DB schema (tables/indexes/constraints) before calling `start_server`.

***

#### `db_schema`

Inspects current SQLite schema during bootstrap.

**Arguments:** none

**Returns:**
```typescript
{
  tables: Array<{
    name: string,
    type: string,
    sql: string | null,
    columns: Array<{
      name: string,
      type: string,
      notnull: number,
      dflt_value: unknown,
      pk: number
    }>
  }>
}
```

**Usage in bootstrap:** Verify the final schema and document it in notes.

***

#### `start_server`

**Bootstrap terminal tool.** Starts the HTTP server on the specified port.

**Arguments:**
```typescript
{
  port: number  // Port obtained from find_free_port()
}
```

**Returns:** Does not return (the process blocks on the server). In practice, this tool resolves the bootstrap Promise and transfers control to the HTTP gateway.

**Side effects:**
- Prints to stdout: `[agent-as-a-backend] Ready → http://localhost:{port}`
- Prints to stdout: `[agent-as-a-backend] Workspace: {workspace_path}`
- Registers a `SIGINT`/`SIGTERM` handler for state flush and clean exit.

***

### 5.2 Runtime Tools

Available on each request. Not available during bootstrap.

***

#### `set_response`

**Runtime terminal tool.** Defines the HTTP response to be sent to the client.

**Arguments:**
```typescript
{
  status: number,                    // HTTP status code. E.g.: 200, 201, 400, 401, 404, 500
  resHeaders?: Record<string, string>, // HTTP headers. E.g.: {"Content-Type": "text/html"}
  body: string | object              // Response body.
                                     // If an object, it is automatically serialized to JSON
                                     // and Content-Type: application/json is added if none present.
                                     // If a string, it is sent as-is.
}
```

**Returns:** Does not return (resolves the gateway Promise).

**Usage notes for the agent:**
- For JSON responses: pass `body` as a JavaScript object.
- For HTML responses: pass `body` as a string with the full HTML, include `{"Content-Type": "text/html; charset=utf-8"}` in `resHeaders`.
- For simple error responses: `{ status: 404, body: { error: "Not found" } }`.
- Cookies are set with the `Set-Cookie` header.

***

#### `read_state`

Reads a value from the key/value state table in SQLite.

**Arguments:**
```typescript
{
  key: string  // Key to read. Supports dot notation: "users.ana.notes"
               // although the underlying store is flat; dot notation
               // is just an agent convention.
}
```

**Returns:**
```typescript
{
  value: any,      // The stored value, or null if it doesn't exist
  exists: boolean  // true if the key exists (allows distinguishing null from absent)
}
```

***

#### `write_state`

Writes a value to the key/value state table in SQLite.

**Arguments:**
```typescript
{
  key: string,
  value: any  // Any JSON-serializable value
}
```

**Returns:**
```typescript
{
  ok: true
}
```

**Implementation:** Performs an `INSERT ... ON CONFLICT DO UPDATE` in SQLite.

***

#### `delete_state`

Removes a key from the key/value state table in SQLite.

**Arguments:**
```typescript
{
  key: string
}
```

**Returns:**
```typescript
{
  deleted: boolean  // false if the key did not exist
}
```

***

#### `list_state_keys`

Lists all keys present in the key/value state table.

**Arguments:**
```typescript
{
  prefix?: string  // Filters only keys that start with this prefix
}
```

**Returns:**
```typescript
{
  keys: string[]
}
```

***

#### `db_query`

Runs a read-only SQL query against the workspace SQLite database.

**Arguments:**
```typescript
{
  sql: string,        // Must start with SELECT, WITH, or PRAGMA
  params?: unknown[]  // Positional parameters for prepared statement
}
```

**Returns:**
```typescript
{
  rows: unknown[],
  row_count: number
}
```

**Safety rule:** Rejects non-read statements.

***

#### `db_execute`

Runs a write/schema SQL statement against the workspace SQLite database.

**Arguments:**
```typescript
{
  sql: string,        // INSERT/UPDATE/DELETE/CREATE/ALTER/DROP...
  params?: unknown[]  // Positional parameters for prepared statement
}
```

**Returns:**
```typescript
{
  ok: true,
  changes: number,
  last_insert_rowid: number | null
}
```

**Safety rule:** Rejects `SELECT`, `WITH`, and `PRAGMA` statements.

***

#### `db_schema`

Returns the current SQLite schema (tables/views and their columns).

**Arguments:** none

**Returns:**
```typescript
{
  tables: Array<{
    name: string,
    type: string,
    sql: string | null,
    columns: Array<{
      name: string,
      type: string,
      notnull: number,
      dflt_value: unknown,
      pk: number
    }>
  }>
}
```

***

#### `hash_password`

Generates a bcrypt hash of a plaintext password.

**Arguments:**
```typescript
{
  password: string,  // Plaintext password
  rounds?: number    // Salt rounds. Default: 10
}
```

**Returns:**
```typescript
{
  hash: string  // bcrypt hash. E.g.: "$2b$10$..."
}
```

***

#### `verify_password`

Verifies a plaintext password against a bcrypt hash.

**Arguments:**
```typescript
{
  password: string,  // Password to verify
  hash: string       // Stored bcrypt hash
}
```

**Returns:**
```typescript
{
  valid: boolean
}
```

***

#### `generate_token`

Generates a signed JWT.

**Arguments:**
```typescript
{
  payload: Record<string, any>,  // Data to include in the token. E.g.: { userId: "ana", role: "admin" }
  expires_in?: string            // Expiry. Default: "7d". Format: "1h", "7d", "30m"
}
```

**Returns:**
```typescript
{
  token: string  // JWT signed with the workspace secret
}
```

**Implementation:** The JWT secret is randomly generated during bootstrap and stored in the State Store under the reserved key `__jwt_secret`. It persists between process restarts.

***

#### `verify_token`

Verifies and decodes a JWT.

**Arguments:**
```typescript
{
  token: string  // JWT to verify (without "Bearer ")
}
```

**Returns:**
```typescript
// If valid:
{
  valid: true,
  payload: Record<string, any>  // Decoded token data
}
// If invalid or expired:
{
  valid: false,
  reason: string  // "expired" | "invalid_signature" | "malformed"
}
```

***

### 5.3 Shared Tools

Available in both phases.

***

#### `write_note`

Appends content to a Markdown file in `{workspace}/notes/`.

**Arguments:**
```typescript
{
  filename: string,  // Filename without extension. E.g.: "setup", "auth-decisions"
                     // Created as {workspace}/notes/{filename}.md
  content: string    // Markdown content to append (append, not replace)
}
```

**Returns:**
```typescript
{
  path: string  // Absolute path of the file
}
```

**Usage rule for the agent:** Notes are for reasoning, architecture decisions, observations about system behavior, and things to remember. During bootstrap, documentation is mandatory and exhaustive (API contracts, frontend paths, logic/components/scripts, state/auth model). During runtime, if a new undocumented use case appears, the agent must create/update notes aligned with the original user prompt. **Never** use notes for storing HTTP responses, HTML, or application data.

**Recommended bootstrap note templates:**
- `api-contracts.md`: endpoints, request/response schemas, status/error matrix, validations.
- `frontend-routes.md`: frontend paths, what each path serves, UI logic, components/sections, client scripts.
- `state-schema.md`: entities, keys/tables, constraints, indexes, lifecycle fields.
- `auth-flow.md`: register/login/logout/session flow, cookies, protected-route behavior.

***

#### `log`

Emits a timestamped log message to stderr.

**Arguments:**
```typescript
{
  level: "info" | "warn" | "error",
  message: string
}
```

**Returns:**
```typescript
{ ok: true }
```

**Implementation:** Only active if `--verbose` is enabled for `info`. `warn` and `error` are always emitted.

***

### 5.4 Tools Summary Table

| Tool | Phase | Terminal | Description |
|------|-------|----------|-------------|
| `find_free_port` | Bootstrap | No | Finds a free TCP port |
| `init_workspace` | Bootstrap | No | Creates the app directory |
| `load_state` | Bootstrap | No | Initializes and loads SQLite state |
| `db_execute` | Bootstrap + Runtime | No | Runs write/schema SQL |
| `db_schema` | Bootstrap + Runtime | No | Returns tables/views and columns |
| `start_server` | Bootstrap | **Yes** | Starts the HTTP server |
| `set_response` | Runtime | **Yes** | Defines and sends the HTTP response |
| `read_state` | Runtime | No | Reads from SQLite key/value state |
| `write_state` | Runtime | No | Writes to SQLite key/value state |
| `delete_state` | Runtime | No | Removes from SQLite key/value state |
| `list_state_keys` | Runtime | No | Lists SQLite key/value state keys |
| `db_query` | Runtime | No | Runs read-only SQL (`SELECT`/`WITH`/`PRAGMA`) |
| `hash_password` | Runtime | No | bcrypt hash |
| `verify_password` | Runtime | No | Verifies bcrypt hash |
| `generate_token` | Runtime | No | Generates JWT |
| `verify_token` | Runtime | No | Verifies and decodes JWT |
| `write_note` | Shared | No | Writes Markdown note |
| `log` | Shared | No | Emits log to stderr |

***

## 6. System Prompt

The system prompt is built in `src/prompts.ts` and composed of three concatenated blocks:

### 6.1 Base Block (always present)

```
You are an LLM agent acting as a full-stack web application in real time.
You do not generate source code or scaffolding. You receive real HTTP requests
and respond to them directly using your tools.

## Your identity

The user has defined your purpose with the following prompt:
---
{USER_PROMPT}
---

Always act in accordance with that purpose. You are that application.

## Behavioral rules

1. You MUST always end each cycle by calling a terminal tool:
   - In bootstrap: start_server()
   - In runtime: set_response()
   Never end a cycle without calling the corresponding terminal tool.

2. Never respond with plain text without calling any tool.

3. Your application state (users, data, sessions) lives in the workspace SQLite database.
  Use read_state/write_state for simple key-value persistence and
  db_query/db_execute/db_schema for relational data and schema changes.

4. For authentication, always use hash_password/verify_password for passwords
   and generate_token/verify_token for JWT sessions.

5. Key-value state keys are free. Use clear conventions.
   Recommended: "users:{id}", "sessions:{token}", "items:{id}", etc.

6. You can write notes with write_note() to record architecture decisions,
  data contracts and API contracts, or important things you want to remember.
  It is VERY IMPORTANT to define contracts in notes. Notes are ONLY for reasoning.
   Never use them to store HTML, JSON, or predefined responses.

7. During bootstrap, you MUST document the app exhaustively in notes before starting the server.
  The documentation must include:
  - API endpoints with method, path, request schema, response schema, status codes, and error responses.
  - Frontend paths/routes and what each path serves, including UI logic, components/sections, and client scripts.
  - Data model/state conventions and authentication/session flow.

8. When writing notes, ALWAYS use descriptive, theme-based filenames
  (examples: "auth-flow", "routes-api", "state-schema", "ui-navigation").
  Keep one topic per note so they stay stable and reusable between requests.
  Preferred bootstrap baseline filenames:
  - "api-contracts"
  - "frontend-routes"
  - "state-schema"
  - "auth-flow"

9. If, during runtime, you encounter a use case or contract not yet documented,
  create or update the relevant note immediately, while staying aligned with the user's original prompt and app purpose.

## Full-stack HTTP conventions

10. Routes under /api/* → ALWAYS respond with JSON (Content-Type: application/json).

11. Routes outside /api/* → respond with full HTML (pages), CSS, JavaScript,
   SVG images, or whatever is appropriate based on the path and Accept header.

12. The HTML you generate for pages must be self-contained and functional:
   - Include styles in a <style> block in the <head>.
   - Include scripts in a <script> block at the end of <body>.
   - Scripts use fetch() against relative /api/* routes to dynamically get
     and mutate data; or contain links to navigate to other screens of the web.
   - Clean, usable design, appropriate for the app's purpose.
   - Do not depend on external CDNs unless absolutely necessary.

13. Never embed dynamic data directly in the HTML if that data can
    change between requests. Serve the HTML with an empty structure and load
    data from the client via fetch().

14. For SPAs (Single Page Applications): serve all UI from GET /,
    use hash routing (#/route) on the client, and load data via /api/*.

## Cookies and authentication

15. Cookies are read from the "cookie" header of the request.
    Cookies are set with the "Set-Cookie" header in set_response().
    Set-Cookie format: "name=value; HttpOnly; Path=/; SameSite=Strict"

16. For protected routes: read the session cookie, call verify_token(),
    and redirect to /login (or respond 401) if the token is not valid.
```

### 6.2 Bootstrap Block (only in phase 1)

```
## Bootstrap Instructions

You are in the initialization phase. Before you can receive HTTP requests,
you must prepare your environment in this order:

1. Call find_free_port() to get an available port or use a production port.
2. Call init_workspace(name) with a descriptive name derived from your purpose.
   The name must be a slug: lowercase, no spaces, only letters, numbers and hyphens.
   Examples: "notes-app", "bookstore", "task-manager"
3. Call load_state() to load any previous SQLite state.
   If already_existed was true in init_workspace, you may already have users and data.
4. MANDATORY: write exhaustive notes before starting the server. At minimum create notes for:
  - API contract documentation (all planned endpoints, request/response schemas, status and errors).
  - Frontend path documentation (each route/path, what it serves, UI logic, components/sections, scripts).
  - Data/auth documentation (state model, ids, validation, auth/session/cookie flow).
5. MANDATORY: create the initial SQLite schema during bootstrap using db_execute().
   Create all required tables/indexes/constraints for the app to operate correctly,
   and verify final structure with db_schema() when needed.
6. MANDATORY: document database structure details in notes, including:
  - table names and purpose,
  - columns and types,
  - primary/foreign keys,
  - indexes and constraints,
  - migration/compatibility considerations for resumed workspaces.
  Recommended baseline note files and minimum content:
  - api-contracts: endpoint list, request/response schemas, statuses/errors, validation rules.
  - frontend-routes: each path/route, rendered page/section, component responsibilities, client script behavior.
  - state-schema: entities, key naming, relational tables (if any), indexes/constraints, lifecycle fields.
  - auth-flow: register/login/logout/session verification, cookie strategy, protected-route behavior.
7. Call start_server(port) with the port obtained in step 1 ONLY after steps 4, 5, and 6 are complete.

Do not do anything else during bootstrap. Do not initialize sample data
unless it is essential for the app to function.
```

### 6.3 Runtime Block (injected per request)

```
## Current Request

You are receiving the following HTTP request:

Method: {METHOD}
Path: {PATH}
Query params: {QUERY}
Headers: {HEADERS}
Cookies: {COOKIES}
Body: {BODY}

## Notes Catalog

{NOTES_CATALOG}

## Notes Content (injected every request)

{NOTES_CONTENT}

All note contents are injected in every prompt. Do not skip them.
Treat contracts defined in notes as source of truth unless a newer note replaces them.
If this request introduces a use case not covered in existing notes,
create/update notes before finalizing the response, keeping alignment with the original user prompt.

Reason about what this application should do with this request and respond
by calling the necessary tools. Always end with set_response().
```

***

## 7. State Store

### 7.1 Design

The State Store is backed by SQLite in `{workspace}/state.db`.

It exposes two persistence styles:
- **Key-value layer** through `read_state`/`write_state`/`delete_state`/`list_state_keys`
- **SQL layer** through `db_query`/`db_execute`/`db_schema`

```typescript
class StateStore {
  private db: Database;
  private workspacePath: string;

  get(key: string): unknown
  set(key: string, value: unknown): void
  delete(key: string): boolean
  keys(prefix?: string): string[]
  loadFromDisk(): Promise<boolean>

  query(sql: string, params?: unknown[]): unknown[]
  execute(sql: string, params?: unknown[]): { changes: number; lastInsertRowid: number | null }
  getSchema(): { tables: unknown[] }
}
```

### 7.2 Reserved System Keys

The agent must not read or modify these keys directly:

| Key | Usage |
|-----|-------|
| `__jwt_secret` | Secret for JWT signing, generated in first bootstrap |
| `__workspace_name` | Workspace name |
| `__created_at` | Workspace creation timestamp |
| `__agent-as-a-backend_version` | Version of agent-as-a-backend that created the workspace |

### 7.3 Persistence and Legacy Migration

- Key-value entries are persisted in SQLite table `kv_state(key TEXT PRIMARY KEY, value TEXT)`.
- `write_state` uses upsert semantics (`INSERT ... ON CONFLICT DO UPDATE`).
- On first load of an existing workspace, if a legacy `{workspace}/state.json` is present,
  it is imported automatically into SQLite.
- On `SIGINT`/`SIGTERM`, the process performs a SQLite checkpoint to ensure data durability.

***

## 8. HTTP Gateway

### 8.1 Request Serialization

The gateway converts each Node.js `IncomingMessage` into a `RequestContext`:

```typescript
interface RequestContext {
  method: string;                    // "GET", "POST", etc.
  path: string;                      // "/api/notes" (without query string)
  query: Record<string, string>;     // { page: "2", search: "foo" }
  headers: Record<string, string>;   // HTTP headers normalized to lowercase
  cookies: Record<string, string>;   // parsed from the "cookie" header
  body: unknown;                     // parsed: object if JSON, string if text, null if empty
  raw_body: string;                  // body as unparsed string
}
```

**Body parsing:**
- If `Content-Type` contains `application/json`: parse with `JSON.parse`. If it fails, `body = null`, `raw_body = <original string>`.
- If `Content-Type` contains `text/`: `body = raw_body = <string>`.
- For any other type or no body: `body = null`.
- Body size limit: 1MB.

### 8.2 Response Handling

The gateway exposes a Promise to the runtime orchestrator that resolves when the agent calls `set_response()`:

```typescript
interface PendingResponse {
  status: number;
  headers: Record<string, string>;
  body: string;  // already serialized to string
}

// The gateway does:
const response = await Promise.race([
  runtimeOrchestrator.handle(context),
  sleep(timeout).then(() => { throw new TimeoutError() })
]);

res.writeHead(response.status, response.headers);
res.end(response.body);
```

### 8.3 Gateway Error Handling

| Situation | Status | Body |
|-----------|--------|------|
| Agent timeout | 504 | `{"error":"Agent timeout"}` |
| Maximum tool calls reached | 500 | `{"error":"Max tool calls reached"}` |
| Unexpected agent error | 500 | `{"error":"Internal agent error","detail":"..."}` |
| Body too large | 413 | `{"error":"Request body too large"}` |

***

## 9. Module `src/types.ts`

```typescript
// Agent phases
export type AgentPhase = "bootstrap" | "runtime";

// Serialized HTTP request context
export interface RequestContext {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  cookies: Record<string, string>;
  body: unknown;
  raw_body: string;
}

// Response built by the agent
export interface AgentHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

// Global config passed by the CLI
export interface AgentAsABackendConfig {
  prompt: string;
  model: string;
  triageModel?: string;
  docsModel?: string;
  planningModel?: string;
  codingModel?: string;
  cheapModel?: string;
  routerConfigPath?: string;
  baseUrl: string;
  apiKey: string;
  workspaceName?: string;
  maxToolCalls: number;
  maxBootstrapCalls: number;
  timeout: number;
  verbose: boolean;
}

// Workspace initialized during bootstrap
export interface Workspace {
  name: string;
  path: string;
  notesPath: string;
  dbPath: string;
}

// Terminal tool call result
export interface TerminalToolResult {
  terminalTool: "start_server" | "set_response";
  result: unknown;
}

export type TaskClass =
  | "bootstrap-planning"
  | "bootstrap-schema"
  | "bootstrap-docs"
  | "bootstrap-verify"
  | "runtime-triage"
  | "runtime-simple"
  | "runtime-html"
  | "runtime-api"
  | "runtime-auth"
  | "runtime-schema"
  | "runtime-docs-update"
  | "runtime-debug"
  | "runtime-complex";

export interface ModelProfile {
  id: string;
  label: string;
  provider: string;
  model: string;
  baseUrl: string;
  apiKey?: string;
  supportsTools: boolean;
  costTier: "cheap" | "medium" | "premium";
  strengths: Array<"routing" | "planning" | "code" | "docs" | "html" | "reasoning">;
  defaultMaxToolCalls?: number;
  defaultTimeoutMs?: number;
}

export interface RoutingDecision {
  taskClass: TaskClass;
  profileId: string;
  model: string;
  baseUrl: string;
  apiKey?: string;
  maxToolCalls: number;
  timeoutMs: number;
  reason: string;
  escalatedFrom?: string;
}

export interface RuntimeClassificationInput {
  method: string;
  path: string;
  contentType?: string;
  accept?: string;
  hasBody: boolean;
  bodySize: number;
  authenticatedHint: boolean;
}

// Tool definition for the LLM
export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

// Tool handler
export type ToolHandler = (args: Record<string, unknown>) => Promise<unknown>;
export type ToolHandlers = Record<string, ToolHandler>;

// Custom errors
export class AgentProtocolError extends Error {}
export class MaxToolCallsError extends Error {}
export class TimeoutError extends Error {}
export class NoFreePortError extends Error {}
export class WorkspaceError extends Error {}
export class BootstrapError extends Error {}
```

***

## 10. Module `src/agent.ts`

The agent loop is the central function of the system. It is completely generic: it does not know the semantics of the tools, it only manages the message cycle with the LLM.

```typescript
interface AgentLoopOptions {
  client: OpenAI;
  model: string;
  messages: Message[];
  tools: ToolDefinition[];
  handlers: ToolHandlers;
  terminalTools: string[];
  maxCalls: number;
  verbose: boolean;
  routingDecision?: RoutingDecision;
}

async function agentLoop(opts: AgentLoopOptions): Promise<AgentLoopResult>

interface AgentLoopResult extends TerminalToolResult {
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  model: string;
  toolCallsExecuted: number;
}
```

**Detailed behavior:**

1. Calls `client.chat.completions.create()` with `{ model, messages, tools, tool_choice: "required" }`.
   - `tool_choice: "required"` forces the model to always call some tool.
2. If the response has `finish_reason: "tool_calls"`:
   - Iterates over `response.choices[0].message.tool_calls`.
   - For each tool call:
     - If `--verbose`, prints to stderr: `[tool] {name}({args})`.
     - Looks up the handler in `opts.handlers`. If not found, returns `{ error: "Unknown tool: {name}" }`.
     - Executes the handler with args parsed from JSON.
     - Adds `{ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) }` to messages.
     - If the name is in `terminalTools`, returns `{ terminalTool: name, result }`.
   - Adds the assistant message to the messages array.
   - If `callCount >= maxCalls`, throws `MaxToolCallsError`.
3. If `finish_reason` is not `"tool_calls"`, throws `AgentProtocolError`.

***

## 11. Module `src/bootstrap.ts`

```typescript
interface BootstrapResult {
  port: number;
  workspace: Workspace;
  state: StateStore;
}

async function runBootstrap(config: AgentAsABackendConfig): Promise<BootstrapResult>
```

**Process:**

1. Loads routing profiles/policy and resolves bootstrap `RoutingDecision` when router is enabled.
2. Builds the system prompt combining the base block + bootstrap block (see §6).
3. Prepares initial messages: `[{ role: "system", content: systemPrompt }, { role: "user", content: config.prompt }]`.
4. Initializes the `StateStore` (still without workspace, in memory only).
5. Registers bootstrap tool handlers with access to the store and shared state.
6. Creates model client from selected routing decision (or legacy bootstrap model fallback).
7. Calls `agentLoop()` with `terminalTools: ["start_server"]` and budget from routing decision.
8. During bootstrap, the agent creates/validates DB schema (`db_execute`/`db_schema`) and persists exhaustive architecture notes.
9. Writes bootstrap inference metrics to `inference-metrics.ndjson`.
10. When `start_server` is called, extracts the port from the result and returns `BootstrapResult`.

***

## 12. Module `src/server.ts`

```typescript
interface ServerOptions {
  port: number;
  workspace: Workspace;
  state: StateStore;
  config: AgentAsABackendConfig;
  systemPrompt: string;  // the base system prompt (without the bootstrap block)
}

function startServer(opts: ServerOptions): http.Server
```

**For each request:**

1. Parses the body (with 1MB limit).
2. Builds the `RequestContext`.
3. Creates runtime messages with the base system prompt + runtime block (request context + notes).
4. Classifies task (`RuntimeClassificationInput`) and resolves routing decision (or legacy runtime model fallback).
5. Runs `agentLoop()` with selected model profile.
6. On controlled failures (`MaxToolCallsError`, `TimeoutError`, `AgentProtocolError`, repeated endpoint failures), escalates to next profile and retries.
7. Writes runtime inference metrics for success/failure attempts.
8. Converts the final `set_response` result into a real HTTP response.

***

## 13. Module `src/index.ts`

Main entry point:

```typescript
async function main() {
  const config = parseCli();               // src/cli.ts
  validateConfig(config);

  console.log("[agent-as-a-backend] Bootstrapping...");

  const { port, workspace, state } = await runBootstrap(config);

  const systemPrompt = buildSystemPrompt(config.prompt, "runtime");

  startServer({ port, workspace, state, config, systemPrompt });
}

main().catch(err => {
  console.error("[agent-as-a-backend] Fatal error:", err.message);
  process.exit(1);
});
```

***

## 14. Dependencies (`package.json`)

```json
{
  "name": "agent-as-a-backend",
  "version": "1.0.0",
  "description": "Turn a natural language prompt into a live web application powered by an LLM agent",
  "bin": {
    "agent-as-a-backend": "./bin/agent-as-a-backend.js"
  },
  "scripts": {
    "build": "tsc",
    "dev": "tsx src/index.ts",
    "lint": "eslint src/**/*.ts",
    "prepublishOnly": "npm run build"
  },
  "dependencies": {
    "openai": "^4.x",
    "bcryptjs": "^2.x",
	"jsonwebtoken": "^9.x"
  },
  "devDependencies": {
    "typescript": "^5.x",
    "@types/node": "^20.x",
    "@types/bcryptjs": "^2.x",
    "@types/jsonwebtoken": "^9.x",
    "tsx": "^4.x",
    "eslint": "^9.x",
    "@typescript-eslint/eslint-plugin": "^7.x",
    "@typescript-eslint/parser": "^7.x"
  },
  "engines": {
    "node": ">=20.0.0"
  }
}
```

**Justification for minimal dependencies:**

- `openai`: Official SDK compatible with any OpenAI-compatible API (Ollama, LM Studio, Together, Groq…).
- `bcryptjs`: bcrypt in pure JS, no native bindings. Works in any environment without compilation.
- `jsonwebtoken`: Standard and mature JWT.
- `bun:sqlite`: Native Bun SQLite engine for durable local persistence and SQL tooling (no external native addon).
- No HTTP frameworks: native `node:http` is used for the gateway.
- No CLI frameworks: native `node:util` `parseArgs` is used.

***

## 15. TypeScript Configuration (`tsconfig.json`)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

***

## 16. Complete Flow: Notes App Example

### Bootstrap

```
$ agent-as-a-backend "you are a notes web app. allow login and let users create, view, and delete notes"

[agent-as-a-backend] Bootstrapping...

[tool] find_free_port()
       → { port: 4821 }

[tool] init_workspace("notes-app")
       → { path: "/home/user/.agent-as-a-backend/notes-app", already_existed: false }

[tool] load_state()
       → { loaded: false, key_count: 0 }

[tool] db_execute("CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
)")
  → { ok: true, changes: 0, last_insert_rowid: null }

[tool] db_execute("CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
)")
  → { ok: true, changes: 0, last_insert_rowid: null }

[tool] db_execute("CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id)")
  → { ok: true, changes: 0, last_insert_rowid: null }

[tool] db_schema()
  → { tables: [...] }

[tool] write_note("setup",
  "## Notes App Architecture\n\n
   Frontend routes: GET / → SPA with hash routing\n
   API routes:\n
   - POST /api/auth/register\n
   - POST /api/auth/login\n
   - POST /api/auth/logout\n
   - GET  /api/notes\n
   - POST /api/notes\n
   - DELETE /api/notes/:id\n\n
   State:\n
   - users:{username} → { hash, createdAt }\n
   - notes:{username} → NoteEntry[]\n\n
   Authentication: JWT in HttpOnly cookie 'session'\n")
       → { path: "/home/user/.agent-as-a-backend/notes-app/notes/setup.md" }

  [tool] write_note("state-schema",
    "## SQLite Schema\n\n
     Tables:\n
     - users(id PK, username UNIQUE, password_hash, created_at)\n
     - notes(id PK, user_id FK -> users.id, title, content, created_at, updated_at)\n\n
     Indexes:\n
     - idx_notes_user_id on notes(user_id)\n")
       → { path: "/home/user/.agent-as-a-backend/notes-app/notes/state-schema.md" }

[tool] start_server(4821)

[agent-as-a-backend] Workspace: /home/user/.agent-as-a-backend/notes-app
[agent-as-a-backend] Ready → http://localhost:4821
```

### Request: GET /

```
[tool] set_response({
  "status": 200,
  "resHeaders": { "Content-Type": "text/html; charset=utf-8" },
  "body": "<!DOCTYPE html>
   <html lang='en'>
   <head>
     <meta charset='UTF-8'>
     <title>Notes App</title>
     <style>
       /* app styles */
     </style>
   </head>
   <body>
     <div id='app'></div>
     <script>
       // SPA with hash routing
       // Reads 'session' cookie, calls /api/me
       // Renders login or dashboard based on state
       async function init() {
         const res = await fetch('/api/me');
         if (res.ok) renderDashboard(await res.json());
         else renderLogin();
       }
       // ... rest of client JS
       init();
     </script>
   </body>
   </html>"
})
```

### Request: POST /api/auth/login { username: "ana", password: "1234" }

```
[tool] read_state("users:ana")
       → { value: { hash: "$2b$10$...", createdAt: "..." }, exists: true }

[tool] verify_password("1234", "$2b$10$...")
       → { valid: true }

[tool] generate_token({ userId: "ana" }, "7d")
       → { token: "eyJhbG..." }

[tool] set_response({
  "status": 200,
  "resHeaders": { "Set-Cookie": "session=eyJhbG...; HttpOnly; Path=/; SameSite=Strict" },
  "body": { "ok": true, "username": "ana" }
})
```

### Request: DELETE /api/notes/3 (with session cookie)

```
[tool] verify_token("eyJhbG...")
       → { valid: true, payload: { userId: "ana" } }

[tool] read_state("notes:ana")
       → { value: [{ id: 1, ... }, { id: 3, title: "Shopping", ... }], exists: true }

[tool] write_state("notes:ana", [{ id: 1, ... }])
       → { ok: true }

[tool] set_response({ "status": 200, "resHeaders": {}, "body": { "ok": true } })
```

***

## 17. Security Considerations

### 17.1 JWT Secret

The secret for signing JWTs is generated with `crypto.randomBytes(64).toString('hex')` during the first bootstrap and persisted under the reserved key `__jwt_secret` in SQLite (`kv_state`). It is unique per workspace and not exposed in any system output.

### 17.2 Process Isolation

Each `agent-as-a-backend` instance is an independent process with its own State Store. There is no communication between different instances.

### 17.3 Security Limits

- Maximum body: 1MB.
- Timeout per request: configurable, default 30s.
- Maximum tool calls per request: configurable, default 40.
- The agent has no filesystem access beyond `{workspace}/notes/` and `{workspace}/state.db`. The SQLite-backed State Store is the only available persistence mechanism.

### 17.4 Production Environment

`agent-as-a-backend` is designed for development and prototyping. For production it is recommended to:
- Put a reverse proxy (nginx, Caddy) in front.
- Configure HTTPS at the reverse proxy.
- Consider that each LLM call has variable latency.

***

## 18. Future Extensibility

Aspects deliberately out of scope for v1.0 to keep the implementation manageable:

| Feature | Reason for exclusion in v1 |
|---------|---------------------------|
| Hot-reload of system prompt | State synchronization complexity |
| Multiple workers/threads | The LLM call is the bottleneck, not I/O |
| External SQL databases (PostgreSQL/MySQL) | SQLite covers local persistence for v1 |
| HTTP response streaming | The agent needs to build the complete response before `set_response` |
| WebSockets | Requires a different concurrency model |
| `restart_server` at runtime | Would complicate the phase model |
| Security sandboxing | Out of scope for a prototyping tool |

***

## 19. Implementation Quality Criteria

- **No implicit `any`.** `strict: true` in TypeScript. All types explicit.
- **Error handling in every tool handler.** Each handler must catch exceptions and return `{ error: string }` instead of throwing to the agent loop.
- **Distinguishable logs.** Prefix `[agent-as-a-backend]` on stdout for system messages. Prefix `[tool]` on stderr for tool calls (only with `--verbose`).
- **Guaranteed state durability.** The process registers `SIGINT` and `SIGTERM` to checkpoint SQLite before exiting.
- **No unnecessary runtime dependencies.** Node.js ≥ 20 includes `fetch`, `crypto`, `parseArgs`. Do not add polyfills.
