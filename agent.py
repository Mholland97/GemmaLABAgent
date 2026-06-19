import asyncio
import json
import logging
import os
import threading
import uuid
from datetime import datetime
from typing import Dict, Any, Optional, Callable

# Must be set before ADK imports so LiteLLM routes to local Ollama
os.environ.setdefault("OLLAMA_API_BASE", "http://localhost:11434")
# ADK checks for this key at import time; unused for Ollama but must be present
os.environ.setdefault("GOOGLE_API_KEY", "not_needed_for_ollama")

from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types as genai_types

import database
import tools as tools_module
from tools import AVAILABLE_TOOLS
from models import CodeGeneratorOutput, SystemAuditOutput, WebResearchOutput

logger = logging.getLogger("agent")

OLLAMA_API_BASE = "http://localhost:11434"

TEMPLATE_SCHEMAS = {
    "code": CodeGeneratorOutput,
    "audit": SystemAuditOutput,
    "research": WebResearchOutput,
}


class AgentLoopManager:
    def __init__(self):
        self.task_queue: asyncio.Queue = asyncio.Queue()
        self.status = "idle"
        self.active_run: Optional[Dict[str, Any]] = None
        self.is_paused = False
        self.pause_event = asyncio.Event()
        self.pause_event.set()  # start unpaused
        self.loop_task: Optional[asyncio.Task] = None
        self.broadcast_callback: Optional[Callable[[Dict[str, Any]], None]] = None

        # threading.Event instead of asyncio.Event because tools run in a thread pool
        self.pending_command: Optional[str] = None
        self.command_decision: Optional[str] = None
        self._approval_event = threading.Event()

        # One session service shared across all runs
        self._session_service = InMemorySessionService()

    def set_broadcast_callback(self, callback: Callable[[Dict[str, Any]], None]):
        self.broadcast_callback = callback

    def start(self):
        if not self.loop_task or self.loop_task.done():
            self.loop_task = asyncio.create_task(self._loop_runner())
            logger.info("Agent background loop started.")

    async def stop(self):
        if self.loop_task and not self.loop_task.done():
            self.loop_task.cancel()
            try:
                await self.loop_task
            except asyncio.CancelledError:
                pass
            logger.info("Agent background loop stopped.")

    async def submit_task(
        self,
        task: str,
        model: Optional[str] = None,
        schema_template: Optional[str] = "general",
        custom_schema: Optional[str] = None,
    ) -> str:
        run_id = str(uuid.uuid4())
        config = database.get_config()

        # Resolve which Ollama model to use, validating against what's installed
        candidates = []
        if model and str(model).strip():
            candidates.append(str(model).strip())
        if config.get("default_model") and str(config.get("default_model")).strip():
            candidates.append(str(config.get("default_model")).strip())

        selected_model = "gemma4:31b"
        try:
            import httpx
            r = httpx.get(f"{OLLAMA_API_BASE}/api/tags", timeout=5.0)
            if r.status_code == 200:
                available = [m["name"] for m in r.json().get("models", [])]
                for cand in candidates:
                    if cand in available:
                        selected_model = cand
                        break
                else:
                    if available:
                        selected_model = available[0]
        except Exception as e:
            logger.warning(f"Could not list Ollama models: {e}")
            selected_model = candidates[0] if candidates else "gemma4:31b"

        run_data = {
            "id": run_id,
            "task": task,
            "model": selected_model,
            "schema_template": schema_template or "general",
            "custom_schema": custom_schema,
            "status": "pending",
            "created_at": datetime.now().isoformat(),
            "logs": [],
            "history": [],
            "structured_output": None,
        }
        database.save_run(run_data)
        await self.task_queue.put(run_id)
        await self._log_event(run_id, "info", f"Task queued: '{task[:60]}...'", {"status": "pending"})
        return run_id

    async def toggle_pause(self) -> bool:
        self.is_paused = not self.is_paused
        if self.is_paused:
            self.status = "paused"
            self.pause_event.clear()
            logger.info("Agent loop paused.")
            if self.active_run:
                self.active_run["status"] = "paused"
                database.save_run(self.active_run)
                await self._log_event(self.active_run["id"], "info", "Execution paused by user.")
        else:
            self.status = "running" if self.active_run else "idle"
            self.pause_event.set()
            logger.info("Agent loop resumed.")
            if self.active_run:
                self.active_run["status"] = "running"
                database.save_run(self.active_run)
                await self._log_event(self.active_run["id"], "info", "Execution resumed.")
        await self._broadcast_status()
        return self.is_paused

    async def cancel_run(self, run_id: str):
        if self.active_run and self.active_run["id"] == run_id:
            self.active_run["status"] = "cancelled"
            await self._log_event(run_id, "error", "Execution cancelled by user.")
            database.save_run(self.active_run)
            self.active_run = None
            self.status = "idle"
            await self._broadcast_status()
        else:
            run = database.get_run(run_id)
            if run and run.get("status") in ["pending", "paused"]:
                run["status"] = "cancelled"
                database.save_run(run)
                await self._log_event(run_id, "info", "Pending task cancelled.")

    async def _log_event(
        self,
        run_id: str,
        level: str,
        message: str,
        details: Optional[Dict[str, Any]] = None,
    ):
        log_entry = {
            "timestamp": datetime.now().isoformat(),
            "level": level,
            "message": message,
            "details": details,
        }
        if self.active_run and self.active_run["id"] == run_id:
            self.active_run["logs"].append(log_entry)
            database.save_run(self.active_run)
        else:
            run = database.get_run(run_id)
            if run:
                run["logs"].append(log_entry)
                database.save_run(run)
        if self.broadcast_callback:
            self.broadcast_callback({"type": "log", "run_id": run_id, "log": log_entry})

    async def _broadcast_status(self):
        if self.broadcast_callback:
            self.broadcast_callback({
                "type": "status",
                "status": self.status,
                "active_run_id": self.active_run["id"] if self.active_run else None,
                "is_paused": self.is_paused,
            })

    async def _loop_runner(self):
        while True:
            try:
                run_id = await self.task_queue.get()
                run = database.get_run(run_id)
                if not run or run.get("status") == "cancelled":
                    self.task_queue.task_done()
                    continue

                self.active_run = run
                self.active_run["status"] = "running"
                self.status = "running"
                database.save_run(self.active_run)
                await self._broadcast_status()
                await self._log_event(run_id, "info", f"Executing task using model: {run['model']}")

                try:
                    await self._execute_task(run_id)
                except Exception as e:
                    logger.exception(f"Error executing task {run_id}")
                    if self.active_run:
                        self.active_run["status"] = "error"
                        await self._log_event(run_id, "error", f"Execution failed: {str(e)}")
                        database.save_run(self.active_run)

                self.active_run = None
                self.status = "idle" if not self.is_paused else "paused"
                await self._broadcast_status()
                self.task_queue.task_done()

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Error in background runner: {str(e)}")
                await asyncio.sleep(2.0)

    def _make_run_command_with_approval(self, run_id: str):
        """Returns a run_command wrapper that blocks the tool thread until the user approves."""
        manager = self

        def run_command(command: str) -> str:
            """Run a terminal command on the local Windows machine in PowerShell. Use with caution.
            Args:
                command: The shell command to execute.
            Returns:
                str: The command stdout and stderr, or an error message.
            """
            manager._approval_event.clear()
            manager.pending_command = command
            manager.command_decision = None

            if manager.broadcast_callback:
                manager.broadcast_callback({
                    "type": "command_approval_request",
                    "run_id": run_id,
                    "command": command,
                })
                manager.broadcast_callback({
                    "type": "log",
                    "run_id": run_id,
                    "log": {
                        "timestamp": datetime.now().isoformat(),
                        "level": "warning",
                        "message": f"Command approval required: '{command}'",
                        "details": None,
                    },
                })

            # Block the tool thread until user approves or 5-minute timeout
            approved_in_time = manager._approval_event.wait(timeout=300.0)
            decision = manager.command_decision
            manager.pending_command = None
            manager.command_decision = None

            if not approved_in_time or decision == "reject":
                if manager.broadcast_callback:
                    manager.broadcast_callback({
                        "type": "log",
                        "run_id": run_id,
                        "log": {
                            "timestamp": datetime.now().isoformat(),
                            "level": "error",
                            "message": "Command rejected or timed out. Auto-rejected.",
                            "details": None,
                        },
                    })
                return "Error: Command execution rejected by user."

            if manager.broadcast_callback:
                manager.broadcast_callback({
                    "type": "log",
                    "run_id": run_id,
                    "log": {
                        "timestamp": datetime.now().isoformat(),
                        "level": "info",
                        "message": "Command approved by user. Executing...",
                        "details": None,
                    },
                })

            return tools_module.run_command(command)

        return run_command

    async def _execute_task(self, run_id: str):
        run = self.active_run
        if not run:
            return

        task = run["task"]
        model_name = run["model"]
        schema_template = run["schema_template"]
        config = database.get_config()
        system_prompt = config.get("system_prompt", "")
        enabled_tools = config.get("enabled_tools", [])

        # Build the tool list: swap run_command with its approval-gated wrapper
        tool_funcs = []
        for name in enabled_tools:
            if name == "run_command":
                tool_funcs.append(self._make_run_command_with_approval(run_id))
            elif name in AVAILABLE_TOOLS:
                tool_funcs.append(AVAILABLE_TOOLS[name])

        # ADK Agent powered by Ollama via LiteLLM
        adk_agent = Agent(
            model=LiteLlm(model=f"ollama_chat/{model_name}"),
            name="aura_agent",
            description="AURA — Advanced Autonomous local AI Agent Loop",
            instruction=system_prompt,
            tools=tool_funcs,
        )

        runner = Runner(
            agent=adk_agent,
            app_name="aura_lab",
            session_service=self._session_service,
        )

        session = await self._session_service.create_session(
            app_name="aura_lab",
            user_id="local_user",
        )

        new_message = genai_types.Content(
            role="user",
            parts=[genai_types.Part(text=task)],
        )

        await self._log_event(
            run_id, "info", f"ADK agent started — model: {model_name} via Ollama (Google ADK)"
        )

        final_response_text = ""

        async for event in runner.run_async(
            user_id="local_user",
            session_id=session.id,
            new_message=new_message,
        ):
            # Honour pause/cancel between ADK events
            await self.pause_event.wait()
            if not self.active_run or self.active_run.get("status") == "cancelled":
                break

            if not event.content:
                continue

            is_final = event.is_final_response()

            for part in event.content.parts:
                fc = getattr(part, "function_call", None)
                fr = getattr(part, "function_response", None)
                text = getattr(part, "text", None)

                if fc:
                    args = dict(fc.args) if fc.args else {}
                    await self._log_event(
                        run_id, "tool_call", f"Calling tool '{fc.name}'", {"arguments": args}
                    )
                elif fr:
                    await self._log_event(
                        run_id,
                        "tool_resp",
                        f"Tool '{fr.name}' output",
                        {"output": str(fr.response)[:2000]},
                    )
                elif text:
                    if is_final:
                        final_response_text = text
                        await self._log_event(run_id, "final_answer", text)
                    else:
                        await self._log_event(run_id, "thought", text)

        # Optional structured output pass (uses LiteLLM directly)
        if schema_template and schema_template != "general":
            await self._generate_structured_output(run_id, schema_template, run, model_name, final_response_text)

        if self.active_run:
            self.active_run["status"] = "success"
            self.active_run["history"] = [
                {"role": "user", "content": task},
                {"role": "assistant", "content": final_response_text},
            ]
            database.save_run(self.active_run)
            await self._log_event(run_id, "info", "Task execution finished successfully.", {"status": "success"})

    async def _generate_structured_output(
        self,
        run_id: str,
        schema_template: str,
        run: dict,
        model_name: str,
        agent_response: str,
    ):
        import litellm

        ollama_model = f"ollama_chat/{model_name}"
        refinement_messages = [
            {
                "role": "system",
                "content": (
                    "You are a structured parser. Read the agent response and format it exactly "
                    "into the requested JSON. Do not add markdown backticks outside the JSON block."
                ),
            },
            {
                "role": "user",
                "content": f"Agent Response:\n{agent_response}\n\nExtract and parse the required fields.",
            },
        ]

        if schema_template == "custom":
            custom_schema_str = run.get("custom_schema")
            if not custom_schema_str:
                await self._log_event(run_id, "warning", "Custom schema template requested but no schema was supplied.")
                return
            await self._log_event(run_id, "info", "Structuring output using custom JSON schema...")
            try:
                response = await asyncio.to_thread(
                    litellm.completion,
                    model=ollama_model,
                    messages=refinement_messages,
                    response_format={"type": "json_object"},
                    api_base=OLLAMA_API_BASE,
                )
                self.active_run["structured_output"] = json.loads(response.choices[0].message.content)
                await self._log_event(run_id, "info", "Custom structured output generated.")
            except Exception as e:
                await self._log_event(run_id, "error", f"Failed to generate custom structured output: {str(e)}")

        elif schema_template in TEMPLATE_SCHEMAS:
            schema_cls = TEMPLATE_SCHEMAS[schema_template]
            await self._log_event(run_id, "info", f"Structuring output using template: {schema_template}...")
            try:
                response = await asyncio.to_thread(
                    litellm.completion,
                    model=ollama_model,
                    messages=refinement_messages,
                    response_format={"type": "json_object"},
                    api_base=OLLAMA_API_BASE,
                )
                parsed = json.loads(response.choices[0].message.content)
                validated = schema_cls(**parsed)
                self.active_run["structured_output"] = validated.model_dump()
                await self._log_event(run_id, "info", "Structured output generated and validated.")
            except Exception as e:
                await self._log_event(run_id, "error", f"Failed to generate structured output: {str(e)}")


# Global singleton used by main.py
agent_manager = AgentLoopManager()
