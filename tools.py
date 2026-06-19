import os
import json
import subprocess
import httpx
import psutil
import platform
from datetime import datetime
from bs4 import BeautifulSoup
from typing import Dict, List, Any, Optional

def read_file(path: str) -> str:
    """
    Read the contents of a file on the local file system.
    Args:
        path: The absolute or relative path to the file.
    Returns:
        str: The file contents, or an error message.
    """
    try:
        if not os.path.exists(path):
            return f"Error: File '{path}' does not exist."
        if os.path.isdir(path):
            return f"Error: '{path}' is a directory, not a file."
        
        # Read file, check size
        size = os.path.getsize(path)
        if size > 500 * 1024: # 500 KB limit
            with open(path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read(500 * 1024)
            return content + "\n\n... [TRUNCATED: File exceeds 500 KB limit]"
            
        with open(path, 'r', encoding='utf-8', errors='ignore') as f:
            return f.read()
    except Exception as e:
        return f"Error reading file '{path}': {str(e)}"

def write_file(path: str, content: str) -> str:
    """
    Write content to a file on the local file system. Will create parent folders if they do not exist.
    Args:
        path: The absolute or relative path to the file.
        content: The text content to write.
    Returns:
        str: A success message, or an error message.
    """
    try:
        # Create directories if they don't exist
        parent_dir = os.path.dirname(os.path.abspath(path))
        if parent_dir and not os.path.exists(parent_dir):
            os.makedirs(parent_dir)
            
        with open(path, 'w', encoding='utf-8') as f:
            f.write(content)
        return f"Success: File successfully written to '{path}' ({len(content)} characters)."
    except Exception as e:
        return f"Error writing file '{path}': {str(e)}"

def list_directory(path: str = ".") -> str:
    """
    List folders and files in a directory on the local system.
    Args:
        path: The directory path to list. Defaults to the current directory '.'.
    Returns:
        str: A formatted string of files and directories with sizes, or an error message.
    """
    try:
        if not os.path.exists(path):
            return f"Error: Path '{path}' does not exist."
        if not os.path.isdir(path):
            return f"Error: Path '{path}' is not a directory."
            
        items = os.listdir(path)
        if not items:
            return f"Directory '{path}' is empty."
            
        lines = []
        lines.append(f"Directory listing for '{os.path.abspath(path)}':")
        for item in items:
            full_path = os.path.join(path, item)
            is_dir = os.path.isdir(full_path)
            size = os.path.getsize(full_path) if not is_dir else 0
            item_type = "[DIR]" if is_dir else f"[{size} bytes]"
            lines.append(f"  {item_type} {item}")
            
        return "\n".join(lines)
    except Exception as e:
        return f"Error listing directory '{path}': {str(e)}"

def run_command(command: str) -> str:
    """
    Run a terminal command on the local Windows machine in PowerShell. Use with caution.
    Args:
        command: The shell command to execute.
    Returns:
        str: The command's stdout and stderr, or an error message.
    """
    try:
        # Execute the command in powershell
        result = subprocess.run(
            ["powershell", "-Command", command],
            capture_output=True,
            text=True,
            timeout=15.0
        )
        output = ""
        if result.stdout:
            output += f"STDOUT:\n{result.stdout}\n"
        if result.stderr:
            output += f"STDERR:\n{result.stderr}\n"
        if not output:
            output = "Command completed successfully with no output."
        return output
    except subprocess.TimeoutExpired:
        return "Error: Command execution timed out (15.0 second limit)."
    except Exception as e:
        return f"Error executing command: {str(e)}"

def search_web(query: str) -> str:
    """
    Search the web for information using DuckDuckGo (HTML).
    Args:
        query: The search term or query.
    Returns:
        str: Bullet points containing titles, links, and text snippets of results.
    """
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        )
    }
    url = f"https://html.duckduckgo.com/html/?q={query}"
    try:
        r = httpx.get(url, headers=headers, timeout=10.0)
        if r.status_code != 200:
            return f"Error: DuckDuckGo search failed with HTTP status code {r.status_code}."
            
        soup = BeautifulSoup(r.text, 'html.parser')
        results = []
        for a_result in soup.select('.result'):
            title_el = a_result.select_one('.result__title a')
            snippet_el = a_result.select_one('.result__snippet')
            if title_el and snippet_el:
                title = title_el.get_text(strip=True)
                link = title_el['href']
                # Skip DuckDuckGo internal ads or redirects
                if "//duckduckgo.com/y.js" in link:
                    continue
                # If absolute link starts with //, prepend https:
                if link.startswith("//"):
                    link = "https:" + link
                elif link.startswith("/"):
                    link = "https://duckduckgo.com" + link
                
                snippet = snippet_el.get_text(strip=True)
                results.append(f"Title: {title}\nURL: {link}\nSnippet: {snippet}\n---")
                
                if len(results) >= 5:
                    break
                    
        if not results:
            return "No web search results found."
        return "\n\n".join(results)
    except Exception as e:
        return f"Error during web search: {str(e)}"

def fetch_url(url: str) -> str:
    """
    Fetch the text content of a web page and strip HTML tags to present a clean text summary.
    Args:
        url: The HTTP or HTTPS URL to load.
    Returns:
        str: Summarized plain text content, truncated to 4000 characters.
    """
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        )
    }
    try:
        r = httpx.get(url, headers=headers, timeout=10.0, follow_redirects=True)
        if r.status_code != 200:
            return f"Error: Failed to fetch url. HTTP status {r.status_code}."
            
        soup = BeautifulSoup(r.text, 'html.parser')
        
        # Remove navigation elements, footers, headers, scripts, styles
        for s in soup(['script', 'style', 'nav', 'footer', 'header', 'iframe']):
            s.decompose()
            
        text = soup.get_text(separator=' ')
        
        # Clean whitespace and strip
        lines = (line.strip() for line in text.splitlines())
        chunks = (phrase.strip() for line in lines for phrase in line.split("  "))
        cleaned_text = '\n'.join(chunk for chunk in chunks if chunk)
        
        if len(cleaned_text) > 4000:
            return cleaned_text[:4000] + "\n\n... [TRUNCATED: web page text exceeds 4000 characters]"
            
        return cleaned_text
    except Exception as e:
        return f"Error fetching URL '{url}': {str(e)}"

MEMORY_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "memory.json")

def _detect_hardware_info():
    """Detect GPU name and VRAM at startup via WMI. Falls back to known specs if unavailable."""
    gpu_name = ""
    vram_gb = 0.0
    try:
        name_res = subprocess.run(
            ["powershell", "-Command",
             "Get-WmiObject Win32_VideoController | Where-Object {$_.AdapterCompatibility -match 'AMD|NVIDIA|Intel'} | Select-Object -First 1 -ExpandProperty Name"],
            capture_output=True, text=True, timeout=6.0
        )
        raw = name_res.stdout.strip().split('\n')[0].strip()
        if raw:
            gpu_name = raw
    except Exception:
        pass
    try:
        vram_res = subprocess.run(
            ["powershell", "-Command",
             r"$k = Get-Item 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0000' -ErrorAction SilentlyContinue; if ($k) { $k.GetValue('HardwareInformation.qwMemorySize') }"],
            capture_output=True, text=True, timeout=6.0
        )
        raw_v = vram_res.stdout.strip()
        if raw_v and raw_v.lstrip('-').isdigit():
            vram_gb = round(abs(int(raw_v)) / (1024 ** 3), 1)
    except Exception:
        pass
    return gpu_name or "AMD Radeon RX 6900 XT", vram_gb if vram_gb > 0 else 16.0

_GPU_NAME, _GPU_VRAM_TOTAL_GB = _detect_hardware_info()

def init_memory():
    """Initializes the memory file and its parent folder if they do not exist."""
    parent_dir = os.path.dirname(MEMORY_FILE)
    if not os.path.exists(parent_dir):
        os.makedirs(parent_dir)
    if not os.path.exists(MEMORY_FILE) or os.path.getsize(MEMORY_FILE) == 0:
        with open(MEMORY_FILE, 'w', encoding='utf-8') as f:
            json.dump({}, f)

def remember(key: str, value: str) -> str:
    """
    Store a piece of information or fact in the local persistent memory.
    Args:
        key: A descriptive title or keyword for the fact.
        value: The detailed information or content to remember.
    Returns:
        str: A success or error message.
    """
    try:
        init_memory()
        with open(MEMORY_FILE, 'r', encoding='utf-8') as f:
            mem = json.load(f)
        mem[key.lower().strip()] = value
        with open(MEMORY_FILE, 'w', encoding='utf-8') as f:
            json.dump(mem, f, indent=4)
        return f"Success: Fact '{key}' has been stored in persistent agent memory."
    except Exception as e:
        return f"Error storing memory: {str(e)}"

def recall(key: str) -> str:
    """
    Retrieve a stored piece of information or fact from local persistent memory.
    Args:
        key: The descriptive title or keyword of the fact to recall.
    Returns:
        str: The content of the recalled fact, or a message indicating it was not found.
    """
    try:
        init_memory()
        with open(MEMORY_FILE, 'r', encoding='utf-8') as f:
            mem = json.load(f)
        val = mem.get(key.lower().strip())
        if val:
            return f"Recalled memory for '{key}': {val}"
        else:
            return f"Fact '{key}' was not found in local memory database."
    except Exception as e:
        return f"Error recalling memory: {str(e)}"

def get_system_status() -> dict:
    """
    Fetch live system statistics including CPU usage, virtual memory, disk usage, RX 6900 XT GPU info, and host OS.
    Returns:
        dict: A dictionary of system resources.
    """
    try:
        cpu_pct = psutil.cpu_percent(interval=0.05)
        mem = psutil.virtual_memory()
        disk = psutil.disk_usage('/')
        
        gpu_name = _GPU_NAME
        gpu_load = 0.0
        vram_total = _GPU_VRAM_TOTAL_GB
        vram_used = 0.0
        
        # 1. Fetch live VRAM usage by checking running Ollama processes
        try:
            r = httpx.get("http://127.0.0.1:11434/api/ps", timeout=0.25)
            if r.status_code == 200:
                ps_data = r.json()
                vram_bytes_sum = 0
                for model in ps_data.get("models", []):
                    vram_bytes_sum += model.get("size_vram", 0)
                vram_used = round(vram_bytes_sum / (1024**3), 2)
        except Exception:
            pass
            
        # 2. Fetch live GPU utilization percentage from Windows Performance Counters
        try:
            cmd = "Get-Counter -Counter '\\GPU Engine(*)\\Utilized Computation' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty CounterSamples"
            res = subprocess.run(["powershell", "-Command", cmd], capture_output=True, text=True, timeout=2.0)
            if res.stdout:
                load_sum = 0.0
                count = 0
                for line in res.stdout.strip().split('\n'):
                    if 'CookedValue' in line:
                        val_str = line.split(':')[-1].strip()
                        try:
                            load_sum += float(val_str)
                            count += 1
                        except ValueError:
                            pass
                if count > 0:
                    # Map sum of engines to single utilization rate (cap at 100)
                    gpu_load = min(round(load_sum * 100, 1), 100.0)
        except Exception:
            pass
            
        return {
            "os": platform.system() + " " + platform.release(),
            "cpu_cores": psutil.cpu_count(logical=True),
            "cpu_percent": cpu_pct,
            "memory_total_gb": round(mem.total / (1024**3), 1),
            "memory_used_gb": round(mem.used / (1024**3), 1),
            "memory_percent": mem.percent,
            "disk_total_gb": round(disk.total / (1024**3), 1),
            "disk_used_gb": round(disk.used / (1024**3), 1),
            "disk_percent": disk.percent,
            "gpu_name": gpu_name,
            "gpu_percent": gpu_load,
            "vram_total_gb": vram_total,
            "vram_used_gb": vram_used,
            "vram_percent": min(round((vram_used / vram_total) * 100, 1), 100.0) if vram_total > 0 else 0.0,
            "hardware_specs": {
                "cpu": "AMD Ryzen 9 7950X (16 Cores, 32 Threads)",
                "gpu": "XFX AMD Radeon RX 6900 XT (16GB GDDR6)",
                "ram": "64 GB DDR5 RAM"
            }
        }
    except Exception as e:
        return {"error": f"Failed to gather system statistics: {str(e)}"}

def get_datetime() -> str:
    """
    Get the current system local date, time, and timezone.
    Returns:
        str: Current formatted date/time.
    """
    now = datetime.now()
    return now.strftime("%Y-%m-%d %H:%M:%S local time")


# Mapping string names to actual Python functions for the agent loop
AVAILABLE_TOOLS = {
    "read_file": read_file,
    "write_file": write_file,
    "list_directory": list_directory,
    "run_command": run_command,
    "search_web": search_web,
    "fetch_url": fetch_url,
    "get_system_status": get_system_status,
    "get_datetime": get_datetime,
    "remember": remember,
    "recall": recall
}
