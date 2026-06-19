import os
import json
from datetime import datetime
from typing import Dict, List, Any, Optional

DB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
DB_FILE = os.path.join(DB_DIR, "db.json")

def init_db():
    """Initializes the database directory and default configuration if they do not exist."""
    if not os.path.exists(DB_DIR):
        os.makedirs(DB_DIR)
    
    if not os.path.exists(DB_FILE):
        default_data = {
            "config": {
                "default_model": "", # Will be dynamically populated from available models
                "enabled_tools": [
                    "read_file", 
                    "write_file", 
                    "list_directory", 
                    "run_command", 
                    "search_web", 
                    "fetch_url", 
                    "get_system_status", 
                    "get_datetime"
                ],
                "system_prompt": (
                    "You are AURA, an advanced autonomous local AI agent loop. "
                    "You have direct access to the local machine through the tools provided. "
                    "You must solve the user's task using the tools in a step-by-step fashion. "
                    "Before calling a tool, explain your reasoning and plan. "
                    "When complete, provide a final response summarizing your actions and results."
                )
            },
            "runs": []
        }
        with open(DB_FILE, 'w', encoding='utf-8') as f:
            json.dump(default_data, f, indent=4)
    else:
        # Database exists, perform migration if system prompt still mentions Antigravity
        try:
            with open(DB_FILE, 'r', encoding='utf-8') as f:
                db_data = json.load(f)
            config = db_data.get("config", {})
            sys_prompt = config.get("system_prompt", "")
            if "Antigravity" in sys_prompt:
                config["system_prompt"] = sys_prompt.replace("Antigravity", "AURA")
                db_data["config"] = config
                with open(DB_FILE, 'w', encoding='utf-8') as f:
                    json.dump(db_data, f, indent=4)
        except Exception as e:
            import logging
            logging.getLogger("database").warning(f"Failed to auto-migrate database prompt: {e}")

def load_db() -> Dict[str, Any]:
    """Loads and returns the entire JSON database."""
    init_db()
    try:
        with open(DB_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        # Fallback in case of corruption
        init_db()
        with open(DB_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)

def save_db(data: Dict[str, Any]):
    """Saves the JSON database to disk."""
    init_db()
    with open(DB_FILE, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=4)

def get_config() -> Dict[str, Any]:
    """Retrieves the global agent configuration."""
    db = load_db()
    return db.get("config", {})

def save_config(config: Dict[str, Any]):
    """Saves the global agent configuration."""
    db = load_db()
    db["config"] = config
    save_db(db)

def get_runs() -> List[Dict[str, Any]]:
    """Retrieves the history of all agent runs, sorted by newest first."""
    db = load_db()
    runs = db.get("runs", [])
    # Return sorted by created_at desc
    return sorted(runs, key=lambda x: x.get("created_at", ""), reverse=True)

def get_run(run_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves a specific run by ID."""
    db = load_db()
    for run in db.get("runs", []):
        if run.get("id") == run_id:
            return run
    return None

def save_run(run_data: Dict[str, Any]):
    """Adds or updates a run record in the database."""
    db = load_db()
    runs = db.get("runs", [])
    
    # Check if run exists and update it, otherwise insert new
    updated = False
    for i, existing_run in enumerate(runs):
        if existing_run.get("id") == run_data.get("id"):
            runs[i] = run_data
            updated = True
            break
            
    if not updated:
        runs.append(run_data)
        
    db["runs"] = runs
    save_db(db)

def delete_run(run_id: str):
    """Deletes a run record from the database."""
    db = load_db()
    db["runs"] = [r for r in db.get("runs", []) if r.get("id") != run_id]
    save_db(db)
