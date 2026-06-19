import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from typing import List, Dict, Any, Optional

import httpx

import database
from models import TaskRequest, ConfigUpdate, ApproveRequest, ModelPullRequest
from tools import get_system_status, AVAILABLE_TOOLS
from agent import agent_manager

# Set up logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("main")

# Active WebSocket connections
active_websockets: List[WebSocket] = []
metrics_broadcaster_task: Optional[asyncio.Task] = None

async def broadcast_json(data: Dict[str, Any]):
    """Sends a JSON message to all active WebSocket connections."""
    disconnected = []
    for ws in active_websockets:
        try:
            await ws.send_json(data)
        except Exception:
            disconnected.append(ws)
            
    for ws in disconnected:
        if ws in active_websockets:
            active_websockets.remove(ws)

def sync_broadcast_callback(data: Dict[str, Any]):
    """Synchronous callback for the Agent Loop Manager to send logs/updates."""
    # Run async broadcast in the current running event loop
    try:
        loop = asyncio.get_running_loop()
        if loop.is_running():
            loop.create_task(broadcast_json(data))
    except RuntimeError:
        pass

async def system_metrics_broadcaster():
    """Background task that broadcasts CPU/RAM utilization to clients every 1.5 seconds."""
    while True:
        try:
            if active_websockets:
                status = get_system_status()
                await broadcast_json({
                    "type": "system_metrics",
                    "metrics": status
                })
        except Exception as e:
            logger.error(f"Error in metrics broadcaster: {str(e)}")
        await asyncio.sleep(1.5)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup actions
    database.init_db()
    
    # Register the agent callback
    agent_manager.set_broadcast_callback(sync_broadcast_callback)
    
    # Start the agent loop
    agent_manager.start()
    
    # Start the system metrics broadcaster
    global metrics_broadcaster_task
    metrics_broadcaster_task = asyncio.create_task(system_metrics_broadcaster())
    logger.info("Application startup complete. Agent loop and system metrics broadcaster initialized.")
    
    yield
    
    # Shutdown actions
    if metrics_broadcaster_task:
        metrics_broadcaster_task.cancel()
        try:
            await metrics_broadcaster_task
        except asyncio.CancelledError:
            pass
            
    await agent_manager.stop()
    logger.info("Application shutdown complete.")

app = FastAPI(title="AURA AI Agent Lab", lifespan=lifespan)

# REST API Endpoints

@app.get("/api/models")
async def get_models():
    """Fetches list of available Ollama models installed locally."""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get("http://localhost:11434/api/tags")
        if r.status_code == 200:
            names = [m["name"] for m in r.json().get("models", [])]
            return {"models": names}
        return {"models": []}
    except Exception as e:
        logger.error(f"Failed to fetch models from Ollama: {str(e)}")
        return {"models": []}

@app.get("/api/config")
async def get_config():
    """Retrieves current global agent configuration."""
    config = database.get_config()
    # Ensure available tools are listed
    config["available_tools"] = list(AVAILABLE_TOOLS.keys())
    return config

@app.post("/api/config")
async def update_config(update: ConfigUpdate):
    """Updates global agent configuration."""
    config = database.get_config()
    config["default_model"] = update.default_model
    config["enabled_tools"] = update.enabled_tools
    config["system_prompt"] = update.system_prompt
    database.save_config(config)
    return {"status": "success", "config": config}

@app.get("/api/runs")
async def list_runs():
    """Lists history of all runs, sorted by created_at desc."""
    return {"runs": database.get_runs()}

@app.get("/api/runs/{run_id}")
async def get_run_details(run_id: str):
    """Retrieves detailed log, history, and outputs of a specific run."""
    run = database.get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Run not found.")
    return run

@app.post("/api/tasks")
async def submit_task(request: TaskRequest):
    """Queues a task in the agent manager."""
    try:
        run_id = await agent_manager.submit_task(
            task=request.task,
            model=request.model,
            schema_template=request.schema_template,
            custom_schema=request.custom_schema
        )
        return {"status": "success", "run_id": run_id}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to queue task: {str(e)}")

@app.post("/api/runs/{run_id}/cancel")
async def cancel_run(run_id: str):
    """Cancels a specific pending or running task."""
    await agent_manager.cancel_run(run_id)
    return {"status": "success"}

@app.post("/api/agent/pause")
async def toggle_agent_pause():
    """Toggles agent loop pause state."""
    is_paused = await agent_manager.toggle_pause()
    return {"status": "success", "is_paused": is_paused}

@app.post("/api/tasks/approve")
async def approve_task_command(request: ApproveRequest):
    """Signal approval or rejection for a pending command execution inside the agent loop."""
    if not agent_manager.active_run or agent_manager.active_run.get("id") != request.run_id:
        raise HTTPException(status_code=400, detail="Requested run is not currently active.")
    if not agent_manager.pending_command:
        raise HTTPException(status_code=400, detail="No command is currently awaiting user approval.")

    agent_manager.command_decision = request.decision
    agent_manager._approval_event.set()  # unblocks the tool thread
    return {"status": "success", "decision": request.decision}

@app.get("/api/tasks/queue")
async def get_task_queue():
    """Returns the list of pending tasks in the execution queue."""
    runs = database.get_runs()
    pending = [r for r in runs if r.get("status") == "pending"]
    return {"queue": pending}

@app.get("/api/system/status")
async def get_system_metrics():
    """Fetch live system utilization metrics."""
    return get_system_status()

@app.post("/api/models/pull")
async def pull_model(request: ModelPullRequest):
    """Trigger an Ollama model pull as a background task."""
    model_name = request.model_name.strip()
    if not model_name:
        raise HTTPException(status_code=400, detail="model_name is required.")

    async def do_pull():
        try:
            proc = await asyncio.create_subprocess_exec(
                "ollama", "pull", model_name,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            await proc.communicate()
            logger.info(f"Model pull complete: {model_name}")
        except Exception as e:
            logger.error(f"Background model pull failed for '{model_name}': {e}")

    asyncio.create_task(do_pull())
    return {"status": "pulling", "model": model_name}

@app.get("/api/memory")
async def export_memory():
    """Export the persistent agent memory as JSON."""
    memory_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "memory.json")
    try:
        if not os.path.exists(memory_file):
            return {}
        with open(memory_file, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to read memory: {str(e)}")

@app.post("/api/memory/import")
async def import_memory(data: Dict[str, Any]):
    """Import/merge the persistent agent memory from JSON."""
    memory_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "memory.json")
    try:
        existing = {}
        if os.path.exists(memory_file):
            with open(memory_file, 'r', encoding='utf-8') as f:
                existing = json.load(f)
        existing.update(data)
        with open(memory_file, 'w', encoding='utf-8') as f:
            json.dump(existing, f, indent=4)
        return {"status": "success", "total_keys": len(existing)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to import memory: {str(e)}")

@app.delete("/api/runs/{run_id}")
async def delete_run_record(run_id: str):
    """Deletes a run record from history."""
    database.delete_run(run_id)
    return {"status": "success"}

# WebSockets Endpoint

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    active_websockets.append(websocket)
    
    # Send initial status
    await websocket.send_json({
        "type": "status",
        "status": agent_manager.status,
        "active_run_id": agent_manager.active_run["id"] if agent_manager.active_run else None,
        "is_paused": agent_manager.is_paused
    })
    
    try:
        while True:
            data = await websocket.receive_text()
            if data == 'ping':
                await websocket.send_text('pong')
    except WebSocketDisconnect:
        if websocket in active_websockets:
            active_websockets.remove(websocket)
    except Exception:
        if websocket in active_websockets:
            active_websockets.remove(websocket)

# Serve Frontend static assets
import os
static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
if not os.path.exists(static_dir):
    os.makedirs(static_dir)

app.mount("/static", StaticFiles(directory=static_dir), name="static")

@app.get("/")
async def serve_dashboard():
    """Serves the primary AG UI dashboard HTML file."""
    index_path = os.path.join(static_dir, "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"message": "Agent Lab server running. Dashboard static assets are missing."}
