from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional

# --- REST Request Models ---

class TaskRequest(BaseModel):
    task: str = Field(..., description="The task or instruction for the agent to execute.")
    model: Optional[str] = Field(None, description="Ollama model to use. If None, the default will be used.")
    schema_template: Optional[str] = Field("general", description="The structured output template to apply: 'general', 'code', 'audit', 'research', or 'custom'.")
    custom_schema: Optional[str] = Field(None, description="Optional custom JSON schema string for 'custom' template.")

class ConfigUpdate(BaseModel):
    default_model: str = Field(..., description="Default Ollama model.")
    enabled_tools: List[str] = Field(..., description="List of enabled tools.")
    system_prompt: str = Field(..., description="System prompt for the agent.")

class ApproveRequest(BaseModel):
    run_id: str = Field(..., description="The ID of the active run.")
    decision: str = Field(..., description="The decision: 'approve' or 'reject'.")

class ModelPullRequest(BaseModel):
    model_name: str = Field(..., description="The Ollama model name to pull (e.g. 'llama3.2:3b').")


# --- Structured Output Schema Templates ---

class CodeGeneratorOutput(BaseModel):
    """Structured output for generating files or code scripts."""
    filename: str = Field(..., description="Name of the file to create or modify.")
    language: str = Field(..., description="Programming language of the code.")
    code: str = Field(..., description="The complete source code without wrapping markdown ticks.")
    explanation: str = Field(..., description="A detailed explanation of how the code works and how to run it.")
    dependencies: List[str] = Field(default=[], description="List of libraries, packages, or imports required.")

class SystemIssue(BaseModel):
    component: str = Field(..., description="The system component affected (e.g. CPU, Disk, Memory, Process).")
    description: str = Field(..., description="Detailed description of the issue or bottleneck.")
    severity: str = Field(..., description="Severity level: 'LOW', 'MEDIUM', 'HIGH', or 'CRITICAL'.")

class SystemWarning(BaseModel):
    component: str = Field(..., description="The system component affected.")
    description: str = Field(..., description="Warning description.")

class SystemAuditOutput(BaseModel):
    """Structured output for auditing local system health, configuration, or security."""
    overall_score: int = Field(..., description="System health score from 0 (terrible) to 100 (excellent).")
    critical_issues: List[SystemIssue] = Field(default=[], description="List of critical issues or bottlenecks found.")
    warnings: List[SystemWarning] = Field(default=[], description="List of warnings or sub-optimal configurations.")
    recommendations: List[str] = Field(..., description="Actionable recommendations to fix issues or optimize the system.")
    summary: str = Field(..., description="Executive summary of the system audit.")

class ResearchSource(BaseModel):
    title: str = Field(..., description="Title of the webpage or resource.")
    url: str = Field(..., description="URL of the source.")
    snippet: str = Field(..., description="Brief relevant text extracted from the source.")

class WebResearchOutput(BaseModel):
    """Structured output for web research, summarizing findings and sourcing references."""
    executive_summary: str = Field(..., description="A concise executive summary of the research findings.")
    key_findings: List[str] = Field(..., description="A list of the main discoveries, answers, or points.")
    sources: List[ResearchSource] = Field(default=[], description="List of web references and source citations used.")
    next_steps: List[str] = Field(default=[], description="Suggested follow-up questions or areas for further study.")
