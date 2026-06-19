/* ==========================================================================
   AURA // DASHBOARD CONTROLLER (app.js)
   ========================================================================= */

let wsConn;
let activeRunId = null;
let reconnectInterval = 3000;
let systemConfig = {};
let pendingCmdRunId = null;
let wsPingInterval = null;
let approvalCountdownInterval = null;
let allRuns = [];  // cache for search filtering
let modelPollInterval = null;

// Cache DOM Elements
const elements = {
    // Header
    agentLed: document.getElementById('agent-led'),
    agentStatusText: document.getElementById('agent-status-text'),
    wsBadge: document.getElementById('ws-badge'),
    globalModelSelect: document.getElementById('global-model-select'),
    pauseResumeBtn: document.getElementById('pause-resume-btn'),
    themeToggleBtn: document.getElementById('theme-toggle-btn'),
    
    // Hardware Monitor
    cpuPct: document.getElementById('cpu-pct'),
    ramPct: document.getElementById('ram-pct'),
    gpuPct: document.getElementById('gpu-pct'),
    vramPct: document.getElementById('vram-pct'),
    cpuRing: document.getElementById('cpu-ring'),
    ramRing: document.getElementById('ram-ring'),
    gpuRing: document.getElementById('gpu-ring'),
    vramRing: document.getElementById('vram-ring'),
    
    // Tools / Prompt
    toolsList: document.getElementById('tools-list'),
    systemPrompt: document.getElementById('system-prompt'),
    saveConfigBtn: document.getElementById('save-config-btn'),
    
    // Command center
    taskForm: document.getElementById('task-form'),
    taskInput: document.getElementById('task-input'),
    templateSelect: document.getElementById('template-select'),
    customSchemaWrapper: document.getElementById('custom-schema-wrapper'),
    customSchemaInput: document.getElementById('custom-schema-input'),
    runTaskBtn: document.getElementById('run-task-btn'),
    activeRunBadge: document.getElementById('active-run-badge'),
    activeRunIdVal: document.getElementById('active-run-id-val'),
    cancelRunBtn: document.getElementById('cancel-run-btn'),
    
    // Terminal
    terminalScreen: document.getElementById('terminal-screen'),
    clearTerminalBtn: document.getElementById('clear-terminal-btn'),
    approvalOverlay: document.getElementById('approval-overlay'),
    approvalCmdDisplay: document.getElementById('approval-cmd-display'),
    approveCmdBtn: document.getElementById('approve-cmd-btn'),
    rejectCmdBtn: document.getElementById('reject-cmd-btn'),
    
    // Tab selectors
    tabButtons: document.querySelectorAll('.tab-btn'),
    tabPanes: document.querySelectorAll('.tab-pane'),
    
    // Output / History panels
    structuredOutputContainer: document.getElementById('structured-output-container'),
    runsQueueList: document.getElementById('runs-queue-list'),
    runsHistoryList: document.getElementById('runs-history-list'),
    toastContainer: document.getElementById('toast-container'),

    // History search
    historySearch: document.getElementById('history-search'),
    historyClearSearch: document.getElementById('history-clear-search'),

    // Memory management
    exportMemoryBtn: document.getElementById('export-memory-btn'),
    importMemoryFile: document.getElementById('import-memory-file'),

    // Model manager
    modelPullInput: document.getElementById('model-pull-input'),
    modelPullBtn: document.getElementById('model-pull-btn'),
    modelPullStatus: document.getElementById('model-pull-status'),

    // Approval countdown
    approvalCountdown: document.getElementById('approval-countdown'),
    countdownVal: document.getElementById('countdown-val')
};

// Configure marked options for safe parsing
if (typeof marked !== 'undefined') {
    marked.setOptions({
        gfm: true,
        breaks: true,
        headerIds: false
    });
}

// ==========================================================================
// INITIALIZATION
// ==========================================================================

document.addEventListener('DOMContentLoaded', () => {
    // Initialize theme from LocalStorage
    initTheme();
    
    // Init SVG progress rings
    initProgressRings();
    
    // Connect WebSockets
    connectWS();
    
    // Load lists from REST API
    loadConfigAndModels();
    fetchRuns();
    fetchQueue();
    
    // Attach Event Listeners
    elements.taskForm.addEventListener('submit', handleTaskSubmit);
    elements.saveConfigBtn.addEventListener('click', saveConfig);
    elements.clearTerminalBtn.addEventListener('click', clearTerminal);
    elements.pauseResumeBtn.addEventListener('click', togglePause);
    elements.cancelRunBtn.addEventListener('click', () => cancelRun(activeRunId));
    
    // Theme Toggle
    elements.themeToggleBtn.addEventListener('click', toggleTheme);
    
    // Custom JSON Schema visibility toggle
    elements.templateSelect.addEventListener('change', () => {
        if (elements.templateSelect.value === 'custom') {
            elements.customSchemaWrapper.style.display = 'block';
        } else {
            elements.customSchemaWrapper.style.display = 'none';
        }
    });
    
    // Command Approval buttons
    elements.approveCmdBtn.addEventListener('click', () => submitCommandApproval('approve'));
    elements.rejectCmdBtn.addEventListener('click', () => submitCommandApproval('reject'));

    // History search
    elements.historySearch.addEventListener('input', () => {
        const q = elements.historySearch.value.trim();
        elements.historyClearSearch.style.display = q ? 'flex' : 'none';
        renderHistoryList(allRuns, q);
    });
    elements.historyClearSearch.addEventListener('click', () => {
        elements.historySearch.value = '';
        elements.historyClearSearch.style.display = 'none';
        renderHistoryList(allRuns, '');
    });

    // Memory management
    elements.exportMemoryBtn.addEventListener('click', exportMemory);
    elements.importMemoryFile.addEventListener('change', importMemory);

    // Model manager
    elements.modelPullBtn.addEventListener('click', pullModel);
    
    // Tab Switching
    elements.tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-tab');
            
            // Update active states in headers
            elements.tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            // Show target panel
            elements.tabPanes.forEach(pane => {
                if (pane.id === targetTab) {
                    pane.classList.add('active');
                } else {
                    pane.classList.remove('active');
                }
            });
            
            // Refresh queue list if switching to queue
            if (targetTab === 'queue-tab') {
                fetchQueue();
            }
        });
    });
});

// ==========================================================================
// THEME & GRAPHICS CONTROLLER
// ==========================================================================

function initTheme() {
    const savedTheme = localStorage.getItem('theme') || 'dark';
    if (savedTheme === 'light') {
        document.body.classList.add('light-theme');
        elements.themeToggleBtn.innerHTML = '<i class="fa-solid fa-sun"></i>';
    } else {
        document.body.classList.remove('light-theme');
        elements.themeToggleBtn.innerHTML = '<i class="fa-solid fa-moon"></i>';
    }
}

function toggleTheme() {
    document.body.classList.toggle('light-theme');
    const isLight = document.body.classList.contains('light-theme');
    localStorage.setItem('theme', isLight ? 'light' : 'dark');
    elements.themeToggleBtn.innerHTML = isLight ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
}

function initProgressRings() {
    setProgress(0, elements.cpuRing);
    setProgress(0, elements.ramRing);
    setProgress(0, elements.gpuRing);
    setProgress(0, elements.vramRing);
}

function setProgress(percent, circle) {
    if (!circle) return;
    const radius = circle.r.baseVal.value;
    const circumference = radius * 2 * Math.PI;
    
    circle.style.strokeDasharray = `${circumference} ${circumference}`;
    const offset = circumference - (percent / 100) * circumference;
    circle.style.strokeDashoffset = offset;
}

// ==========================================================================
// WEBSOCKET COMMUNICATION
// ==========================================================================

function connectWS() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    
    wsConn = new WebSocket(wsUrl);
    
    wsConn.onopen = () => {
        elements.wsBadge.className = "ws-indicator online";
        elements.wsBadge.querySelector('span').textContent = "ONLINE";
        showToast("Connected to Agent Lab backend via WebSocket.", "success");

        // Start heartbeat ping every 25 seconds
        if (wsPingInterval) clearInterval(wsPingInterval);
        wsPingInterval = setInterval(() => {
            if (wsConn && wsConn.readyState === WebSocket.OPEN) {
                wsConn.send('ping');
            }
        }, 25000);
    };

    wsConn.onclose = () => {
        elements.wsBadge.className = "ws-indicator";
        elements.wsBadge.querySelector('span').textContent = "OFFLINE";
        updateAgentLED("idle", "DISCONNECTED");
        if (wsPingInterval) { clearInterval(wsPingInterval); wsPingInterval = null; }
        setTimeout(connectWS, reconnectInterval);
    };

    wsConn.onmessage = (event) => {
        if (event.data === 'pong') return;  // heartbeat response
        const msg = JSON.parse(event.data);
        handleWSMessage(msg);
    };
}

function handleWSMessage(msg) {
    switch(msg.type) {
        case 'status':
            handleStatusUpdate(msg);
            break;
        case 'log':
            appendTerminalLog(msg.log);
            break;
        case 'system_metrics':
            updateSystemMetrics(msg.metrics);
            break;
        case 'command_approval_request':
            handleCommandApprovalRequest(msg);
            break;
    }
}

function handleStatusUpdate(data) {
    const isPaused = data.is_paused;
    const activeRun = data.active_run_id;
    const status = data.status;
    
    activeRunId = activeRun;
    
    // Update Pause button
    if (isPaused) {
        elements.pauseResumeBtn.innerHTML = '<i class="fa-solid fa-play"></i> Resume';
        elements.pauseResumeBtn.className = "control-btn paused-state";
        updateAgentLED("paused", "PAUSED");
    } else {
        elements.pauseResumeBtn.innerHTML = '<i class="fa-solid fa-pause"></i> Pause';
        elements.pauseResumeBtn.className = "control-btn";
        
        if (status === "running") {
            updateAgentLED("thinking", "RUNNING LOOP");
        } else {
            updateAgentLED("idle", "AGENT IDLE");
        }
    }
    
    // Update Active Run Banner
    if (activeRun) {
        elements.activeRunIdVal.textContent = activeRun.substring(0, 8) + "...";
        elements.activeRunBadge.style.display = "inline-flex";
        elements.runTaskBtn.disabled = true;
        elements.runTaskBtn.style.opacity = 0.5;
    } else {
        elements.activeRunBadge.style.display = "none";
        elements.runTaskBtn.disabled = false;
        elements.runTaskBtn.style.opacity = 1;
        
        // Hide overlay just in case a run completes/fails while modal is up
        elements.approvalOverlay.style.display = "none";
        pendingCmdRunId = null;
        if (approvalCountdownInterval) { clearInterval(approvalCountdownInterval); approvalCountdownInterval = null; }
        
        // Refresh listings
        fetchRuns();
        fetchQueue();
    }
}

function updateAgentLED(state, label) {
    elements.agentLed.className = "pulse-led";
    if (state === "thinking") {
        elements.agentLed.classList.add("thinking");
    } else if (state === "paused") {
        elements.agentLed.classList.add("paused");
    } else if (state === "idle") {
        elements.agentLed.classList.add("idle");
    }
    elements.agentStatusText.textContent = label;
}

function updateSystemMetrics(metrics) {
    if (metrics.error) return;
    
    // Update percentages
    elements.cpuPct.textContent = `${Math.round(metrics.cpu_percent)}%`;
    elements.ramPct.textContent = `${Math.round(metrics.memory_percent)}%`;
    elements.gpuPct.textContent = `${Math.round(metrics.gpu_percent)}%`;
    elements.vramPct.textContent = `${Math.round(metrics.vram_percent)}%`;
    
    // Update SVG rings
    setProgress(metrics.cpu_percent, elements.cpuRing);
    setProgress(metrics.memory_percent, elements.ramRing);
    setProgress(metrics.gpu_percent, elements.gpuRing);
    setProgress(metrics.vram_percent, elements.vramRing);
    
    // Update labels
    const specs = metrics.hardware_specs;
    if (specs) {
        // GPU Spec label updates showing model + VRAM usage
        document.getElementById('spec-cpu').textContent = specs.cpu;
        document.getElementById('spec-gpu').textContent = `${specs.gpu} (${metrics.vram_used_gb} / ${metrics.vram_total_gb} GB)`;
        document.getElementById('spec-ram').textContent = specs.ram;
    }
}

function handleCommandApprovalRequest(msg) {
    pendingCmdRunId = msg.run_id;
    elements.approvalCmdDisplay.textContent = msg.command;
    elements.approvalOverlay.style.display = "flex";
    showToast("Terminal Command execution requires user approval!", "error");
    startApprovalCountdown(300);
}

function startApprovalCountdown(seconds) {
    if (approvalCountdownInterval) clearInterval(approvalCountdownInterval);
    let remaining = seconds;

    function formatTime(s) {
        const m = Math.floor(s / 60);
        const sec = s % 60;
        return `${m}:${String(sec).padStart(2, '0')}`;
    }

    elements.countdownVal.textContent = formatTime(remaining);
    elements.approvalCountdown.style.display = 'block';

    approvalCountdownInterval = setInterval(() => {
        remaining--;
        if (remaining <= 0) {
            clearInterval(approvalCountdownInterval);
            approvalCountdownInterval = null;
            elements.approvalOverlay.style.display = 'none';
            elements.approvalCountdown.style.display = 'none';
            pendingCmdRunId = null;
        } else {
            elements.countdownVal.textContent = formatTime(remaining);
            // Turn red in last 60 seconds
            elements.approvalCountdown.style.color = remaining <= 60 ? 'var(--accent-danger)' : '';
        }
    }, 1000);
}

async function submitCommandApproval(decision) {
    if (!pendingCmdRunId) return;
    if (approvalCountdownInterval) { clearInterval(approvalCountdownInterval); approvalCountdownInterval = null; }
    elements.approvalOverlay.style.display = "none";
    try {
        const res = await fetch('/api/tasks/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                run_id: pendingCmdRunId,
                decision: decision
            })
        });
        
        if (res.ok) {
            showToast(`Command ${decision === 'approve' ? 'Approved' : 'Rejected'}.`, "success");
        } else {
            showToast("Failed to submit command approval decision.", "error");
        }
    } catch (err) {
        showToast("Error sending approval signal: " + err.message, "error");
    } finally {
        pendingCmdRunId = null;
    }
}

// ==========================================================================
// REST API INTEGRATIONS
// ==========================================================================

async function loadConfigAndModels() {
    try {
        // Fetch config and models concurrently
        const [configRes, modelsRes] = await Promise.all([
            fetch('/api/config').then(r => r.json()),
            fetch('/api/models').then(r => r.json())
        ]);
        
        systemConfig = configRes;
        
        // Populate system prompt and tools list
        elements.systemPrompt.value = systemConfig.system_prompt;
        elements.toolsList.innerHTML = '';
        systemConfig.available_tools.forEach(toolName => {
            const isEnabled = systemConfig.enabled_tools.includes(toolName);
            const friendlyDesc = getToolDescription(toolName);
            
            const toolItem = document.createElement('div');
            toolItem.className = 'tool-switch-wrapper';
            toolItem.innerHTML = `
                <div class="tool-switch-label">
                    <span class="tool-switch-name">${toolName}</span>
                    <span class="tool-switch-desc">${friendlyDesc}</span>
                </div>
                <label class="switch">
                    <input type="checkbox" class="tool-checkbox" value="${toolName}" ${isEnabled ? 'checked' : ''}>
                    <span class="slider"></span>
                </label>
            `;
            elements.toolsList.appendChild(toolItem);
        });
        
        // Populate model select dropdown
        elements.globalModelSelect.innerHTML = '';
        if (modelsRes.models.length === 0) {
            elements.globalModelSelect.innerHTML = '<option value="">No local models found</option>';
            showToast("No Ollama models detected. Check if Ollama is running.", "error");
        } else {
            modelsRes.models.forEach(model => {
                const opt = document.createElement('option');
                opt.value = model;
                opt.textContent = model;
                elements.globalModelSelect.appendChild(opt);
            });
            
            // Set default model from config if it exists and is installed
            if (systemConfig.default_model && modelsRes.models.includes(systemConfig.default_model)) {
                elements.globalModelSelect.value = systemConfig.default_model;
            } else if (modelsRes.models.length > 0) {
                // If default model is empty or not installed, pick first option
                elements.globalModelSelect.value = modelsRes.models[0];
            }
        }
    } catch (err) {
        console.error("Error loading config and models:", err);
        showToast("Error connecting to backend API: " + err.message, "error");
    }
}

async function saveConfig() {
    const checkboxes = document.querySelectorAll('.tool-checkbox');
    const enabledTools = [];
    checkboxes.forEach(cb => {
        if (cb.checked) enabledTools.push(cb.value);
    });
    
    const defaultModel = elements.globalModelSelect.value;
    const systemPromptText = elements.systemPrompt.value;
    
    try {
        const res = await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                default_model: defaultModel,
                enabled_tools: enabledTools,
                system_prompt: systemPromptText
            })
        });
        
        if (res.ok) {
            showToast("Agent settings successfully updated.", "success");
            await loadConfigAndModels();
        } else {
            showToast("Failed to save configuration.", "error");
        }
    } catch (err) {
        showToast("Error updating configurations: " + err.message, "error");
    }
}

async function fetchQueue() {
    try {
        const res = await fetch('/api/tasks/queue');
        const data = await res.json();
        
        elements.runsQueueList.innerHTML = '';
        if (!data.queue || data.queue.length === 0) {
            elements.runsQueueList.innerHTML = `
                <div class="empty-state">
                    <i class="fa-solid fa-layer-group"></i>
                    <p>Queue is empty</p>
                    <span>No tasks are currently waiting in the execution pipeline.</span>
                </div>
            `;
            return;
        }
        
        data.queue.forEach(run => {
            const queueItem = document.createElement('div');
            queueItem.className = 'queue-item';
            
            queueItem.innerHTML = `
                <div class="queue-item-details">
                    <span class="queue-item-task">${escapeHTML(run.task)}</span>
                    <div class="queue-item-meta">
                        <span>Model: <span class="queue-item-model">${escapeHTML(run.model)}</span></span>
                        <span>Mode: ${escapeHTML((run.schema_template || '').toUpperCase())}</span>
                    </div>
                </div>
                <button class="queue-cancel-btn" data-run-id="${escapeHTML(run.id)}">Cancel</button>
            `;
            queueItem.querySelector('.queue-cancel-btn').addEventListener('click', () => cancelRun(run.id));
            elements.runsQueueList.appendChild(queueItem);
        });
    } catch (err) {
        console.error("Failed to fetch queue", err);
    }
}

async function fetchRuns() {
    try {
        const res = await fetch('/api/runs');
        const data = await res.json();
        allRuns = data.runs || [];
        const currentQuery = elements.historySearch ? elements.historySearch.value.trim() : '';
        renderHistoryList(allRuns, currentQuery);
    } catch (err) {
        console.error("Error loading history list", err);
    }
}

function renderHistoryList(runs, query) {
    elements.runsHistoryList.innerHTML = '';

    let filtered = runs;
    if (query) {
        const q = query.toLowerCase();
        filtered = runs.filter(r =>
            (r.task || '').toLowerCase().includes(q) ||
            (r.model || '').toLowerCase().includes(q) ||
            (r.status || '').toLowerCase().includes(q) ||
            (r.schema_template || '').toLowerCase().includes(q)
        );
    }

    if (filtered.length === 0) {
        elements.runsHistoryList.innerHTML = query
            ? `<div class="empty-state"><i class="fa-solid fa-filter"></i><p>No runs match "${escapeHTML(query)}"</p></div>`
            : `<div class="empty-state"><i class="fa-solid fa-folder-open"></i><p>No past execution logs found.</p></div>`;
        return;
    }

    filtered.forEach(run => {
        const histItem = document.createElement('div');
        histItem.className = 'history-item';
        histItem.onclick = () => loadRunDetails(run.id);

        const timeStr = new Date(run.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const dateStr = new Date(run.created_at).toLocaleDateString([], { month: 'short', day: 'numeric' });

        let statusClass = "success";
        if (run.status === "error" || run.status === "cancelled") statusClass = "error";
        if (run.status === "running") statusClass = "running";
        if (run.status === "pending") statusClass = "pending";

        histItem.innerHTML = `
            <div class="history-item-header">
                <span class="history-item-model">${escapeHTML(run.model)}</span>
                <span class="history-item-status ${statusClass}">${escapeHTML(run.status)}</span>
            </div>
            <div class="history-item-task">${escapeHTML(run.task)}</div>
            <div class="history-item-footer">
                <span>Template: ${escapeHTML((run.schema_template || '').toUpperCase())}</span>
                <span>${dateStr} ${timeStr}</span>
            </div>
        `;

        // Right-click context menu for delete
        histItem.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (confirm(`Delete this run record?\n"${run.task.substring(0, 60)}"`)) {
                deleteRun(run.id);
            }
        });

        elements.runsHistoryList.appendChild(histItem);
    });
}

async function handleTaskSubmit(e) {
    e.preventDefault();
    const taskText = elements.taskInput.value.trim();
    
    let selectedModel = elements.globalModelSelect.value;
    // Fallback: if selectedModel is empty/falsy, look for the first valid option in the selector
    if (!selectedModel && elements.globalModelSelect.options.length > 0) {
        for (let i = 0; i < elements.globalModelSelect.options.length; i++) {
            const optVal = elements.globalModelSelect.options[i].value;
            if (optVal) {
                selectedModel = optVal;
                elements.globalModelSelect.value = optVal;
                break;
            }
        }
    }
    
    const outputMode = elements.templateSelect.value;
    
    if (!taskText) return;
    
    // Parse custom schema if in custom template mode
    let customSchemaStr = null;
    if (outputMode === 'custom') {
        customSchemaStr = elements.customSchemaInput.value.trim();
        if (!customSchemaStr) {
            showToast("Custom JSON Schema Template is empty. Please enter a valid JSON schema.", "error");
            return;
        }
        try {
            JSON.parse(customSchemaStr);
        } catch (ex) {
            showToast("Invalid JSON in Custom Schema input: " + ex.message, "error");
            return;
        }
    }
    
    clearTerminal();
    appendSystemLine(`Initiating loop with model '${selectedModel}' and structured output mode '${outputMode}'...`);
    
    try {
        const res = await fetch('/api/tasks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                task: taskText,
                model: selectedModel,
                schema_template: outputMode,
                custom_schema: customSchemaStr
            })
        });
        
        if (res.ok) {
            showToast("Task successfully queued in loop manager.", "success");
            elements.taskInput.value = '';
            elements.customSchemaInput.value = '';
            elements.customSchemaWrapper.style.display = 'none';
            elements.templateSelect.value = 'general';
            
            // Switch tabs to Structured Output automatically
            elements.tabButtons[0].click();
        } else {
            const errData = await res.json();
            showToast(`Execution request failed: ${errData.detail}`, "error");
        }
    } catch (err) {
        showToast("Network error submitting task: " + err.message, "error");
    }
}

async function loadRunDetails(runId) {
    try {
        const res = await fetch(`/api/runs/${runId}`);
        const run = await res.json();
        
        clearTerminal();
        appendSystemLine(`Loaded history for run: ${runId}`);
        
        if (run.logs && run.logs.length > 0) {
            run.logs.forEach(log => appendTerminalLog(log));
        } else {
            appendSystemLine("No logs found for this run.");
        }
        
        renderStructuredOutput(run);
        
        // Switch to Structured Tab view
        elements.tabButtons[0].click();
        
        showToast("Loaded run history successfully.", "success");
    } catch (err) {
        showToast("Error retrieving run history details: " + err.message, "error");
    }
}

async function cancelRun(runId) {
    if (!runId) return;
    try {
        const res = await fetch(`/api/runs/${runId}/cancel`, { method: 'POST' });
        if (res.ok) {
            showToast("Agent loop execution cancelled.", "success");
            fetchQueue();
        }
    } catch (err) {
        showToast("Error cancelling run: " + err.message, "error");
    }
}

async function togglePause() {
    try {
        const res = await fetch('/api/agent/pause', { method: 'POST' });
        if (res.ok) {
            const data = await res.json();
            const stateText = data.is_paused ? "PAUSED" : "ACTIVE";
            showToast(`Agent loop state set to ${stateText}.`, "success");
        }
    } catch (err) {
        showToast("Error pausing loop: " + err.message, "error");
    }
}

// ==========================================================================
// RENDERERS & FORMATTING
// ==========================================================================

function renderStructuredOutput(run) {
    const container = elements.structuredOutputContainer;
    const template = run.schema_template;
    const output = run.structured_output;
    
    container.innerHTML = '';
    
    // Helper to render Markdown cleanly
    const mdRender = (txt) => {
        if (!txt) return '';
        if (typeof marked !== 'undefined') {
            return marked.parse(txt);
        }
        return escapeHTML(txt).replace(/\n/g, '<br>');
    };
    
    // If no structured output is present, render general text or fallback
    if (!output) {
        let finalResponse = "No response generated yet.";
        if (run.logs) {
            const finalLog = run.logs.find(l => l.level === "final_answer");
            if (finalLog) finalResponse = finalLog.message;
        }
        
        container.innerHTML = `
            <div class="struct-output-wrap">
                <div class="struct-header">
                    <div class="struct-title">General Assistant Response</div>
                    <div class="struct-subtitle">Standard Text Output</div>
                </div>
                <div class="code-out-explanation markdown-body">${mdRender(finalResponse)}</div>
                <div class="download-bar">
                    <button class="download-btn" onclick="downloadTextFile('response_${run.id.substring(0,8)}.txt', \`${escapeBackticks(finalResponse)}\`)">
                        <i class="fa-solid fa-download"></i> Export Text
                    </button>
                </div>
            </div>
        `;
        return;
    }
    
    if (template === "code") {
        const deps = output.dependencies || [];
        const depTags = deps.map(d => `<span class="tag">${escapeHTML(d)}</span>`).join('');
        
        container.innerHTML = `
            <div class="struct-output-wrap">
                <div class="struct-header">
                    <div class="struct-title">File Generator Output</div>
                    <div class="struct-subtitle">Code / Script Asset</div>
                </div>
                
                <div class="code-out-filename">
                    <span><i class="fa-solid fa-file-code"></i> ${escapeHTML(output.filename || 'script')}</span>
                    <button class="clipboard-btn" onclick="copyToClipboard(this, \`code-block-out\`)">
                        <i class="fa-solid fa-copy"></i> Copy
                    </button>
                </div>
                <pre class="code-out-pre"><code id="code-block-out" class="language-python">${escapeHTML(output.code || '')}</code></pre>
                
                <div class="audit-section-title">Requirements & Dependencies</div>
                <div class="tag-list">
                    ${depTags || '<span class="tag" style="background:none; border-style:dashed;">No external libs</span>'}
                </div>
                
                <div class="audit-section-title">Detailed Explanation</div>
                <div class="code-out-explanation markdown-body">${mdRender(output.explanation || 'No explanation supplied.')}</div>
                
                <div class="download-bar">
                    <button class="download-btn" onclick="downloadTextFile('${escapeHTML(output.filename || 'script.py')}', \`${escapeBackticks(output.code || '')}\`)">
                        <i class="fa-solid fa-download"></i> Download Code
                    </button>
                </div>
            </div>
        `;
        
        // Apply Prism Syntax Highlighting
        const codeElement = document.getElementById('code-block-out');
        if (codeElement && typeof Prism !== 'undefined') {
            Prism.highlightElement(codeElement);
        }
    } 
    else if (template === "audit") {
        const score = output.overall_score || 0;
        let borderClass = "";
        let scoreLabel = "Excellent";
        
        if (score < 50) {
            borderClass = "danger-border";
            scoreLabel = "Critical Status";
        } else if (score < 80) {
            borderClass = "warning-border";
            scoreLabel = "Warning Status";
        }
        
        const criticals = output.critical_issues || [];
        const warnings = output.warnings || [];
        const recommendations = output.recommendations || [];
        
        let issuesHTML = '';
        criticals.forEach(issue => {
            issuesHTML += `
                <div class="audit-issue-item">
                    <div class="issue-meta">
                        <span><i class="fa-solid fa-triangle-exclamation" style="color:var(--accent-danger)"></i> ${escapeHTML(issue.component)}</span>
                        <span class="issue-severity CRITICAL">${escapeHTML(issue.severity)}</span>
                    </div>
                    <div>${escapeHTML(issue.description)}</div>
                </div>
            `;
        });
        
        warnings.forEach(warn => {
            issuesHTML += `
                <div class="audit-issue-item warning-item">
                    <div class="issue-meta">
                        <span><i class="fa-solid fa-circle-exclamation" style="color:var(--accent-warning)"></i> ${escapeHTML(warn.component)}</span>
                        <span class="issue-severity MEDIUM">WARNING</span>
                    </div>
                    <div>${escapeHTML(warn.description)}</div>
                </div>
            `;
        });
        
        let recsHTML = '';
        recommendations.forEach(rec => {
            recsHTML += `<li>${escapeHTML(rec)}</li>`;
        });
        
        container.innerHTML = `
            <div class="struct-output-wrap">
                <div class="struct-header">
                    <div class="struct-title">System Audit & Health</div>
                    <div class="struct-subtitle">Security, Hardware, and Configuration Report</div>
                </div>
                
                <div class="audit-score-wrap">
                    <div class="audit-score-circle ${borderClass}">${score}</div>
                    <div class="audit-score-desc">
                        <h4>Overall Score: ${score}/100</h4>
                        <p>Status: <strong>${scoreLabel}</strong></p>
                    </div>
                </div>
                
                <div class="audit-section-title">Summary Findings</div>
                <div class="code-out-explanation markdown-body">${mdRender(output.summary || '')}</div>
                
                ${issuesHTML ? `
                    <div class="audit-section-title">Issues & Concerns Found (${criticals.length + warnings.length})</div>
                    <div class="audit-issues-list">${issuesHTML}</div>
                ` : `
                    <div class="audit-section-title">Issues & Concerns Found</div>
                    <div style="font-size:11px; color:var(--accent-success); margin:6px 0;"><i class="fa-solid fa-circle-check"></i> System is completely optimized. No issues detected.</div>
                `}
                
                <div class="audit-section-title">Actionable Recommendations</div>
                <ul class="bullet-list">${recsHTML || '<li>No recommendations required.</li>'}</ul>
                
                <div class="download-bar">
                    <button class="download-btn" onclick="downloadAuditReport(\`${escapeBackticks(JSON.stringify(output))\`)">
                        <i class="fa-solid fa-download"></i> Export Markdown Report
                    </button>
                </div>
            </div>
        `;
    } 
    else if (template === "research") {
        const findings = output.key_findings || [];
        const nextSteps = output.next_steps || [];
        const sources = output.sources || [];
        
        let findingsHTML = '';
        findings.forEach(f => {
            findingsHTML += `<li>${escapeHTML(f)}</li>`;
        });
        
        let stepsHTML = '';
        nextSteps.forEach(s => {
            stepsHTML += `<li>${escapeHTML(s)}</li>`;
        });
        
        let sourcesHTML = '';
        sources.forEach(src => {
            sourcesHTML += `
                <div class="source-card">
                    <div class="source-card-title">${escapeHTML(src.title)}</div>
                    <a class="source-card-url" href="${escapeHTML(src.url)}" target="_blank"><i class="fa-solid fa-link"></i> ${escapeHTML(src.url)}</a>
                    <div class="source-card-snippet">"${escapeHTML(src.snippet)}"</div>
                </div>
            `;
        });
        
        container.innerHTML = `
            <div class="struct-output-wrap">
                <div class="struct-header">
                    <div class="struct-title">Web Research Summary</div>
                    <div class="struct-subtitle">Autonomous Web Agent Citations</div>
                </div>
                
                <div class="audit-section-title">Executive Summary</div>
                <div class="code-out-explanation markdown-body">${mdRender(output.executive_summary || '')}</div>
                
                <div class="audit-section-title">Key Discoveries</div>
                <ul class="bullet-list">${findingsHTML || '<li>No findings generated.</li>'}</ul>
                
                <div class="audit-section-title">Sources & Citations</div>
                <div class="research-sources-grid">${sourcesHTML || '<div style="font-size:11px; color:var(--text-muted);">No web URLs cited.</div>'}</div>
                
                <div class="audit-section-title">Suggested Follow-Up Study</div>
                <ul class="bullet-list">${stepsHTML || '<li>No next steps suggested.</li>'}</ul>
                
                <div class="download-bar">
                    <button class="download-btn" onclick="downloadResearchReport(\`${escapeBackticks(JSON.stringify(output))\`)">
                        <i class="fa-solid fa-download"></i> Export Markdown Report
                    </button>
                </div>
            </div>
        `;
    }
    else if (template === "custom") {
        // Pretty print custom JSON
        const prettyJson = JSON.stringify(output, null, 4);
        container.innerHTML = `
            <div class="struct-output-wrap">
                <div class="struct-header">
                    <div class="struct-title">Custom Structured Output</div>
                    <div class="struct-subtitle">Enforced JSON Schema Results</div>
                </div>
                
                <div class="code-out-filename">
                    <span><i class="fa-solid fa-braces"></i> custom_output.json</span>
                    <button class="clipboard-btn" onclick="copyToClipboard(this, \`code-block-out-json\`)">
                        <i class="fa-solid fa-copy"></i> Copy
                    </button>
                </div>
                <pre class="code-out-pre"><code id="code-block-out-json" class="language-json">${escapeHTML(prettyJson)}</code></pre>
                
                <div class="download-bar">
                    <button class="download-btn" onclick="downloadTextFile('custom_output_${run.id.substring(0,8)}.json', \`${escapeBackticks(prettyJson)}\`)">
                        <i class="fa-solid fa-download"></i> Download JSON
                    </button>
                </div>
            </div>
        `;
        
        const codeElement = document.getElementById('code-block-out-json');
        if (codeElement && typeof Prism !== 'undefined') {
            Prism.highlightElement(codeElement);
        }
    }
}

// ==========================================================================
// TERMINAL UTILITIES
// ==========================================================================

function appendTerminalLog(log) {
    const screen = elements.terminalScreen;
    
    // Remove the approval overlay if present and we've gotten a new log (i.e. task resumed)
    if (log.level !== 'warning' || !log.message.includes('approval required')) {
        elements.approvalOverlay.style.display = "none";
    }
    
    const line = document.createElement('div');
    line.className = 'terminal-line';
    
    const time = new Date(log.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const prefix = `[${time}] `;
    
    let formattedText = '';
    
    switch (log.level) {
        case 'info':
            line.classList.add('info-msg');
            formattedText = `${prefix}[SYSTEM] ${log.message}`;
            break;
        case 'warning':
            line.classList.add('warning-msg');
            formattedText = `${prefix}[WARN] ${log.message}`;
            break;
        case 'error':
            line.classList.add('error-msg');
            formattedText = `${prefix}[ERROR] ${log.message}`;
            break;
        case 'thought':
            line.classList.add('thought-msg');
            
            // Collapsible reasoning tags formatting
            const plainReasoning = log.message.replace(/<\/?think>/g, '').trim();
            formattedText = `${prefix}[REASONING]:\n${plainReasoning}`;
            break;
        case 'tool_call':
            line.classList.add('tool-call-msg');
            const args = log.details && log.details.arguments ? JSON.stringify(log.details.arguments) : '';
            formattedText = `${prefix}[TOOL CALL] -> ${log.message} ${args}`;
            break;
        case 'tool_resp':
            line.classList.add('tool-resp-msg');
            const output = log.details && log.details.output ? log.details.output : log.message;
            formattedText = `[TOOL RESULT]:\n${output}`;
            break;
        case 'final_answer':
            line.classList.add('final-answer-msg');
            formattedText = `${prefix}[FINAL OUTPUT]:\n${log.message}`;
            break;
        default:
            line.classList.add('system-msg');
            formattedText = `${prefix}${log.message}`;
    }
    
    line.textContent = formattedText;
    
    // Check if there is already an approval overlay inside screen, insert before it
    const overlay = document.getElementById('approval-overlay');
    if (overlay) {
        screen.insertBefore(line, overlay);
    } else {
        screen.appendChild(line);
    }
    
    screen.scrollTop = screen.scrollHeight;
}

function appendSystemLine(msg) {
    const screen = elements.terminalScreen;
    const line = document.createElement('div');
    line.className = 'terminal-line system-msg';
    line.textContent = `[${new Date().toLocaleTimeString([], { hour12: false })}] [SYSTEM] ${msg}`;
    
    const overlay = document.getElementById('approval-overlay');
    if (overlay) {
        screen.insertBefore(line, overlay);
    } else {
        screen.appendChild(line);
    }
    
    screen.scrollTop = screen.scrollHeight;
}

function clearTerminal() {
    // Keep the approval overlay when clearing logs
    const overlay = document.getElementById('approval-overlay');
    elements.terminalScreen.innerHTML = '';
    if (overlay) {
        elements.terminalScreen.appendChild(overlay);
    }
}

// ==========================================================================
// EXPORT / DOWNLOAD HELPERS
// ==========================================================================

function downloadTextFile(filename, text) {
    const element = document.createElement('a');
    element.setAttribute('href', 'data:text/plain;charset=utf-8,' + encodeURIComponent(text));
    element.setAttribute('download', filename);
    element.style.display = 'none';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
    showToast(`Downloaded asset: ${filename}`, "success");
}

function downloadAuditReport(jsonStr) {
    const data = JSON.parse(jsonStr);
    let md = `# System Health Audit Report\n\n`;
    md += `**Date**: ${new Date().toLocaleString()}\n`;
    md += `**Overall Score**: ${data.overall_score}/100\n\n`;
    md += `## Executive Summary\n\n${data.summary}\n\n`;
    
    if (data.critical_issues && data.critical_issues.length > 0) {
        md += `## Critical Issues & Bottlenecks\n\n`;
        data.critical_issues.forEach(i => {
            md += `### [${i.severity}] ${i.component}\n${i.description}\n\n`;
        });
    }
    
    if (data.warnings && data.warnings.length > 0) {
        md += `## Warnings\n\n`;
        data.warnings.forEach(w => {
            md += `- **${w.component}**: ${w.description}\n`;
        });
        md += `\n`;
    }
    
    md += `## Recommended Mitigations\n\n`;
    data.recommendations.forEach(r => {
        md += `1. ${r}\n`;
    });
    
    downloadTextFile('system_audit_report.md', md);
}

function downloadResearchReport(jsonStr) {
    const data = JSON.parse(jsonStr);
    let md = `# Web Research Findings\n\n`;
    md += `**Date**: ${new Date().toLocaleString()}\n\n`;
    md += `## Executive Summary\n\n${data.executive_summary}\n\n`;
    
    md += `## Key Discoveries\n\n`;
    data.key_findings.forEach(f => {
        md += `- ${f}\n`;
    });
    md += `\n`;
    
    if (data.sources && data.sources.length > 0) {
        md += `## Cited References\n\n`;
        data.sources.forEach(s => {
            md += `- **${s.title}** - [Link](${s.url})\n  > "${s.snippet}"\n\n`;
        });
    }
    
    md += `## Suggested Next Study Areas\n\n`;
    data.next_steps.forEach(ns => {
        md += `- ${ns}\n`;
    });
    
    downloadTextFile('web_research_report.md', md);
}

// ==========================================================================
// MEMORY MANAGEMENT
// ==========================================================================

async function exportMemory() {
    try {
        const res = await fetch('/api/memory');
        if (!res.ok) { showToast("Failed to export memory.", "error"); return; }
        const data = await res.json();
        downloadTextFile('aura_memory.json', JSON.stringify(data, null, 2));
        showToast(`Memory exported: ${Object.keys(data).length} entries.`, "success");
    } catch (err) {
        showToast("Error exporting memory: " + err.message, "error");
    }
}

async function importMemory(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = JSON.parse(e.target.result);
            const res = await fetch('/api/memory/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            if (res.ok) {
                const result = await res.json();
                showToast(`Memory imported successfully. Total entries: ${result.total_keys}.`, "success");
            } else {
                showToast("Failed to import memory.", "error");
            }
        } catch (err) {
            showToast("Invalid JSON file or import error: " + err.message, "error");
        }
        event.target.value = '';  // reset file input
    };
    reader.readAsText(file);
}

// ==========================================================================
// MODEL MANAGER
// ==========================================================================

async function pullModel() {
    const modelName = elements.modelPullInput.value.trim();
    if (!modelName) { showToast("Enter a model name to pull.", "error"); return; }

    elements.modelPullBtn.disabled = true;
    elements.modelPullStatus.textContent = `Pulling ${modelName}… this may take several minutes.`;
    elements.modelPullStatus.style.display = 'block';
    elements.modelPullStatus.className = 'model-pull-status pulling';

    try {
        const res = await fetch('/api/models/pull', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model_name: modelName })
        });
        if (!res.ok) {
            const err = await res.json();
            elements.modelPullStatus.textContent = `Pull failed: ${err.detail}`;
            elements.modelPullStatus.className = 'model-pull-status error';
            showToast(`Failed to pull model: ${err.detail}`, "error");
            elements.modelPullBtn.disabled = false;
            return;
        }
        showToast(`Pulling '${modelName}' in background. Polling for completion…`, "success");

        // Poll /api/models until the model appears (up to 10 minutes)
        if (modelPollInterval) clearInterval(modelPollInterval);
        const deadline = Date.now() + 10 * 60 * 1000;
        modelPollInterval = setInterval(async () => {
            try {
                const mRes = await fetch('/api/models');
                const mData = await mRes.json();
                if ((mData.models || []).includes(modelName)) {
                    clearInterval(modelPollInterval); modelPollInterval = null;
                    elements.modelPullStatus.textContent = `'${modelName}' is ready!`;
                    elements.modelPullStatus.className = 'model-pull-status done';
                    elements.modelPullInput.value = '';
                    elements.modelPullBtn.disabled = false;
                    showToast(`Model '${modelName}' successfully pulled.`, "success");
                    await loadConfigAndModels();
                } else if (Date.now() > deadline) {
                    clearInterval(modelPollInterval); modelPollInterval = null;
                    elements.modelPullStatus.textContent = 'Pull is taking longer than expected. Check Ollama logs.';
                    elements.modelPullStatus.className = 'model-pull-status error';
                    elements.modelPullBtn.disabled = false;
                }
            } catch (_) {}
        }, 8000);
    } catch (err) {
        elements.modelPullStatus.textContent = `Network error: ${err.message}`;
        elements.modelPullStatus.className = 'model-pull-status error';
        elements.modelPullBtn.disabled = false;
    }
}

// ==========================================================================
// RUN HISTORY DELETE
// ==========================================================================

async function deleteRun(runId) {
    try {
        const res = await fetch(`/api/runs/${runId}`, { method: 'DELETE' });
        if (res.ok) {
            showToast("Run record deleted.", "success");
            await fetchRuns();
        } else {
            showToast("Failed to delete run record.", "error");
        }
    } catch (err) {
        showToast("Error deleting run: " + err.message, "error");
    }
}

// ==========================================================================
// TOAST NOTIFICATIONS & UTILITIES
// ==========================================================================

function showToast(message, type = "success") {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    let icon = '<i class="fa-solid fa-circle-check" style="color:var(--accent-success)"></i>';
    if (type === "error") {
        icon = '<i class="fa-solid fa-triangle-exclamation" style="color:var(--accent-danger)"></i>';
    }
    
    toast.innerHTML = `${icon} <span>${escapeHTML(message)}</span>`;
    elements.toastContainer.appendChild(toast);
    
    setTimeout(() => {
        toast.style.animation = 'toast-slide-in 0.3s ease reverse forwards';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

function copyToClipboard(btn, elemId) {
    const codeElem = document.getElementById(elemId);
    if (!codeElem) return;
    
    navigator.clipboard.writeText(codeElem.textContent).then(() => {
        btn.innerHTML = '<i class="fa-solid fa-check" style="color:var(--accent-success)"></i> Copied';
        setTimeout(() => {
            btn.innerHTML = '<i class="fa-solid fa-copy"></i> Copy';
        }, 2000);
    }).catch(err => {
        showToast("Clipboard copy failed: " + err, "error");
    });
}

function escapeHTML(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g, 
        tag => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;'
        }[tag] || tag)
    );
}

function escapeBackticks(str) {
    if (!str) return '';
    return str.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
}

function getToolDescription(name) {
    const descriptions = {
        "read_file": "Reads local files (text only)",
        "write_file": "Writes assets and edits file contents",
        "list_directory": "Inspects directory folders/contents",
        "run_command": "Executes powershell terminal commands",
        "search_web": "Scrapes DuckDuckGo search queries",
        "fetch_url": "Extracts text summaries from web URLs",
        "get_system_status": "Monitors CPU, RAM, & GPU load rates",
        "get_datetime": "Checks system timezone and local dates",
        "remember": "Stores persistent facts in memory.json",
        "recall": "Recalls persistent facts from memory.json"
    };
    return descriptions[name] || "Custom system integration skill";
}
