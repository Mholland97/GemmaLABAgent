# AURA — Advanced Autonomous local AI Agent Loop

A self-hosted AI agent that reasons, calls tools, and monitors your hardware. No cloud. No API keys. Runs entirely on your GPU via Ollama.

---

## Stack

| Layer | Technology |
|---|---|
| Orchestration | [Google ADK](https://adk.dev) 2.3 — Agent/Runner/Session event loop |
| Inference | [Ollama](https://ollama.com) via LiteLLM (`ollama_chat/` prefix) |
| Default model | **gemma4:31b** — 31B params, native tool-call support |
| API + UI | FastAPI + WebSocket — glassmorphism dashboard at `:8000` |

---

## Quickstart

**Requirements:** Python 3.10+, [Ollama](https://ollama.com) installed and running.

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Pull the model
ollama pull gemma4:31b

# 3. Start
uvicorn main:app --port 8000
```

Open **http://localhost:8000** → write a task → watch the agent loop.

Any Ollama model with tool support works. Check with:
```bash
ollama show gemma4:31b   # look for "tools" under Capabilities
```

---

## Tools

The agent has 10 registered tools. Enable or disable any from the dashboard. `run_command` requires explicit approval before each execution.

| Tool | What it does |
|---|---|
| `read_file` | Read any local file up to 500 KB |
| `write_file` | Write or create files; auto-creates parent directories |
| `list_directory` | List files and folders at any path |
| `run_command` ⚠️ | Execute PowerShell — user approval required per command |
| `search_web` | DuckDuckGo search, returns top 5 results with snippets |
| `fetch_url` | Fetch a web page stripped to clean plain text |
| `get_system_status` | Live CPU, RAM, GPU, VRAM, and disk metrics |
| `get_datetime` | Current local date, time, and timezone |
| `remember` | Store a fact in persistent local memory (`data/memory.json`) |
| `recall` | Retrieve a fact from persistent local memory |

---

## How the ADK loop works

```
Task Queue  →  ADK Runner.run_async()  →  gemma4:31b
                        ↕                       ↕
               WebSocket broadcast      Tool Executor (thread pool)
```

Each task runs through ADK's `Runner.run_async()`, which handles the full model → tool → model cycle internally. AURA subscribes to the event stream and maps three event types to WebSocket log entries streamed to the dashboard in real time:

- `part.function_call` → `tool_call` log entry
- `part.function_response` → `tool_resp` log entry  
- `part.text` (final) → `final_answer` log entry

The `run_command` tool blocks its thread pool slot via `threading.Event` until the user clicks approve in the UI overlay.

---

## Configuration

All settings live in `data/db.json` and are editable live from the dashboard sidebar.

| Key | Default | Description |
|---|---|---|
| `default_model` | `gemma4:31b` | Ollama model used when none is specified in the task |
| `enabled_tools` | all 10 | Whitelist of tool names the agent is allowed to call |
| `system_prompt` | AURA identity | Injected as the system message at the start of every session |

Environment variables set automatically at startup (in `agent.py`):

```bash
OLLAMA_API_BASE=http://localhost:11434   # LiteLLM routing
GOOGLE_API_KEY=not_needed_for_ollama    # ADK import guard
```

---

## Structured output templates

Submit a task with a `schema_template` to get a validated JSON response in addition to the agent's reasoning log:

| Template | Schema | Use for |
|---|---|---|
| `code` | `CodeGeneratorOutput` | Code generation with filename, language, dependencies |
| `audit` | `SystemAuditOutput` | System health score (0–100) with issues and recommendations |
| `research` | `WebResearchOutput` | Research findings with cited sources and next steps |
| `custom` | your JSON schema | Pass a `custom_schema` string with the task |

---

## Project layout

```
GemmaLABAgent/
├── agent.py        # AgentLoopManager — task queue, ADK runner, WebSocket broadcast
├── main.py         # FastAPI app — REST API + WebSocket endpoint
├── tools.py        # 10 tool functions registered with ADK
├── database.py     # JSON persistence (data/db.json)
├── models.py       # Pydantic schemas — API requests + structured output templates
├── requirements.txt
├── static/
│   ├── index.html  # Dashboard UI
│   ├── app.js
│   └── style.css
└── data/
    ├── db.json     # Run history + configuration
    └── memory.json # Persistent agent memory (key-value store)
```

---

## Hardware this was built on

- CPU: AMD Ryzen 9 7950X (16 cores)
- GPU: XFX AMD Radeon RX 6900 XT — 16 GB GDDR6
- RAM: 64 GB DDR5

gemma4:31b fits in 16 GB VRAM. First run takes ~60–90 seconds to load; subsequent runs are fast.

---

MIT License
