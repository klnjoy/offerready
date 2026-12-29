"""
Build the docs/ folder for this MkDocs site.

Content comes from three places:

1. content/            -- pages you author by hand (Technologies, GenAI Topics).
                          Copied verbatim into docs/.
2. Source roots        -- existing personal *.md (study book, interview prep,
                          project READMEs). Copied and grouped by purpose.
3. extracted/ modules  -- course-module folders (PDFs/notebooks/etc). One
                          generated "catalog" page each, mapped under the
                          matching GenAI topic.

The script also regenerates:
  - docs/index.md      -- a card-grid landing page.
  - the nav: block in mkdocs.yml (between # NAV:BEGIN / # NAV:END markers),
    with icons on each top-level section.

Run:  python sync_docs.py
Then: python -m mkdocs serve   (or  build --clean)
"""

from __future__ import annotations

import json
import os
import posixpath
import re
import shutil
from pathlib import Path

# ---------------------------------------------------------------------------
# Paths & configuration
# ---------------------------------------------------------------------------

SITE_ROOT = Path(__file__).resolve().parent
DOCS_DIR = SITE_ROOT / "docs"
CONTENT_DIR = SITE_ROOT / "content"          # hand-authored pages
MKDOCS_YML = SITE_ROOT / "mkdocs.yml"

# Local source of the personal GenAI study material. This is a machine-specific
# path, so it's read from an environment variable (set GENAI_SOURCE_ROOT) with a
# sensible local fallback. Nothing here is committed-specific.
GENAI_ROOT = Path(
    os.environ.get("GENAI_SOURCE_ROOT")
    or (Path.home() / "GENAI-AGENTICAI")
)
EXTRACTED_DIR = GENAI_ROOT / "extracted"

# Personal *.md source roots (label used only for dest folder name).
#   - personal-docs/  : in-repo, self-authored study/interview/project docs
#                       (always present; drives Interview Guide + Projects).
#   - GENAI_ROOT      : optional external study book + course modules; only used
#                       locally when GENAI_SOURCE_ROOT is set. Absent in CI.
SOURCE_ROOTS: list[tuple[str, Path]] = [
    ("Personal-SourceCode", SITE_ROOT / "personal-docs"),
    ("GENAI-AGENTICAI", GENAI_ROOT),
]

MODULES_SECTION = "Course-Modules"

# Files/folders under docs/ that are NOT regenerated (survive a sync).
KEEP_IN_DOCS = {"assets"}

# Never copy markdown living inside these directory names.
EXCLUDE_DIR_NAMES = {
    ".git", ".venv", "venv", "node_modules",
    "site", "genai-docs-site",
    "weeklystatus_2026",     # office/work
    "extracted",             # handled as module catalog pages
    "content",               # copied separately, verbatim
    "aws-transfer-family",   # setup/infra — not GenAI, excluded
    "data-strategy-website", # marketing/LinkedIn content — not GenAI study
    "genai-poc",             # rendered fully by build_code_project_pages();
                             # skip generic *.md sync to avoid a duplicate
                             # README-only "…Learning" page in the nav.
}

# Module folder-name fragments to skip entirely.
EXCLUDE_MODULE_FRAGMENTS = ("DAILY-LOGS", "DAILY RECORDINGS")

# Specific markdown files never copied into the site. Add a filename here to keep
# it local-only (e.g. anything with confidential/employer-specific material).
EXCLUDE_FILE_NAMES: set[str] = set()

# Files copied into docs/ but kept OUT of the auto-generated nav catalog because
# they're placed explicitly elsewhere in the nav (avoids duplicate entries).
COPY_NO_CATALOG: set[str] = {
    "Pricing.md",
    "Lab_Scenario_Drills.md",
    "Lab_LiveCoding_Drills.md",
    "Lab_Hackathon_Builds.md",
}

# Explicit page registry (Phase 1 organization, Dec 2026): pages whose nav
# placement is decided here, not by keyword matching. write_nav() places
# these explicitly; validate_nav_coverage() fails the sync if any built page
# is in no nav and not allowlisted, so a new page can never silently vanish.
PAGE_REGISTRY: dict[str, str] = {
    "Personal-SourceCode/Snowflake_Scenarios.md": "Interview Prep > Technical Deep Dive > Data",
    "Personal-SourceCode/Snowflake_Cortex_Interview_QA.md": "Interview Prep > Technical Deep Dive > Data",
    "Personal-SourceCode/Data_Modeling_Interview_QA.md": "Interview Prep > Technical Deep Dive > Data",
    "Personal-SourceCode/Statistics_Experimentation_Interview_QA.md": "Interview Prep > Technical Deep Dive > Data",
    "Personal-SourceCode/Azure_GCP_Interview_QA.md": "Interview Prep > Technical Deep Dive > Platform",
    "Personal-SourceCode/ML_System_Design_Interview_QA.md": "Interview Prep > Technical Deep Dive > AI",
    "Personal-SourceCode/DSA_Interview_QA.md": "Interview Prep > Coding",
    "Personal-SourceCode/Path_Data_Platform.md": "Interview Prep > Role tracks > Data Engineer",
    "Personal-SourceCode/Path_Staff_Principal_Architect.md": "Interview Prep > Role tracks > Architect / Staff",
    "GenAI-Topics/agent-diagrams/index.md": "Learn > Foundations",
    "GenAI-Topics/chunking/index.md": "Learn > Foundations",
    "GenAI-Topics/evals/index.md": "Learn > Foundations",
    "GenAI-Topics/ffnn/index.md": "Learn > Foundations",
    "GenAI-Topics/ai-economics/index.md": "Learn > Foundations",
    "GenAI-Topics/free-courses/index.md": "Learn > Foundations",
    "Help/step-by-step.md": "Help",
    "Projects/portfolio/index.md": "Build > Labs & Projects",
    "Snowflake/index.md": "Learn > Snowflake hub",
    "For/ai-engineers/index.md": "Interview Prep > Role tracks > AI Engineer",
    "For/data-engineers/index.md": "Interview Prep > Role tracks > Data Engineer",
    "For/forward-deployed-engineers/index.md": "Interview Prep > Role tracks > FDE",
    "For/platform-engineers/index.md": "Interview Prep > Role tracks > AI Platform",
    "For/architects/index.md": "Interview Prep > Role tracks > Architect / Staff",
    "For/staff-engineers/index.md": "Interview Prep > Role tracks > Architect / Staff",
}

# Built pages intentionally NOT in nav: moved-to-app redirect stubs, footer /
# legal pages, pricing, and the interactive practice pages that live in the
# app. Anything else missing from nav fails validate_nav_coverage().
NAV_ALLOWLIST: set[str] = {
    "Account/index.md", "Analyze/index.md", "Dashboard/index.md",
    "Gap-Analysis/index.md", "My-Jobs/index.md", "Practice/index.md",
    "Practice-Scenarios/index.md", "Question-Bank/index.md",
    "Sample-Walkthrough/index.md", "Start-Here/index.md",
    "About/index.md", "Compare/index.md", "Security/index.md",
    "Changelog/index.md", "Contact/index.md", "Privacy/index.md",
    "Terms/index.md", "Disclaimer/index.md",
    "Personal-SourceCode/Pricing.md",
    "Personal-SourceCode/Interview_Practice.md",
    "Personal-SourceCode/Interview_Master_Simulator.md",
    "Personal-SourceCode/Interview_Progress.md",
}
# Prefixes whose pages are generated/preserved outside nav control.
NAV_ALLOWLIST_PREFIXES: tuple[str, ...] = ("Course-Modules/", "assets/")


def validate_nav_coverage(nav_lines: list[str]) -> None:
    """Fail if a built page is in no nav and not allowlisted/registered.

    This is the guard against keyword-generated nav silently dropping pages
    (e.g. Snowflake_Scenarios.md matching no Interview keyword). Register the
    page in PAGE_REGISTRY and place it in write_nav(), or allowlist it with a
    reason, instead of letting it vanish.
    """
    nav_paths = set()
    for line in nav_lines:
        m = re.search(r":\s+(\S+\.md)\s*$", line.strip())
        if m:
            nav_paths.add(m.group(1))
        elif line.strip().startswith("- ") and line.strip().endswith(".md"):
            nav_paths.add(line.strip()[2:].strip())
    missing = []
    for md in sorted(DOCS_DIR.rglob("*.md")):
        rel = md.relative_to(DOCS_DIR).as_posix()
        if rel in nav_paths or rel in NAV_ALLOWLIST:
            continue
        if rel.startswith(NAV_ALLOWLIST_PREFIXES):
            continue
        missing.append(rel)
    unregistered = [rel for rel in missing if rel not in PAGE_REGISTRY]
    if missing:
        raise SystemExit(
            "NAV GUARD: built pages missing from nav: " + ", ".join(missing)
            + ". Place them in write_nav() and register in PAGE_REGISTRY, "
            "or add to NAV_ALLOWLIST with a reason."
        )
    # Registered pages must actually be placed, not just listed.
    absent = [rel for rel in PAGE_REGISTRY
              if (DOCS_DIR / rel).exists() and rel not in nav_paths]
    if absent:
        raise SystemExit(
            "NAV GUARD: registered pages not placed in nav: " + ", ".join(absent)
        )


# ---------------------------------------------------------------------------
# Front-page / nav categories for the *readable* personal docs
# ---------------------------------------------------------------------------

# (name, icon shortcode, keyword matchers)
CATEGORIES: list[tuple[str, str, tuple[str, ...]]] = [
    ("Study Guide", ":material-book-open-variant:",
     ("study-book", "study book", "complete-study")),
    ("Interview Guide", ":material-account-tie:",
     ("interview", "coding-interview", "qa", "fde", "livecoding")),
    ("Projects & POCs", ":material-rocket-launch:",
     ("poc", "project", "architecture", "sql-assistant", "procurement",
      "langchain", "langgraph", "lambda", "crud", "knowledge base",
      "knowledge-base", "agentcore", "bedrock", "bot")),
    ("Setup & Infrastructure", ":material-cog:",
     ("setup", "transfer-family", "deployment", "infra")),
]
CATEGORY_ICONS = {name: icon for name, icon, _ in CATEGORIES}
CATEGORY_ICONS["More"] = ":material-dots-horizontal:"

# Clean, ordered nav labels for specific pages (by dest filename). Lets us show
# short readable labels in a deliberate order instead of long auto-titles.
# (rel_dest basename -> (order, short label)).
NAV_LABEL_OVERRIDES: dict[str, tuple[int, str]] = {
    # Interview Guide — landing + practice first, then role-specific,
    # then per-technology advanced Q&A banks.
    "Interview_Guide_Overview.md": (0, "Overview & Study Path"),
    "Interview_Practice.md": (1, "Practice (Mock Session)"),
    "Interview_Progress.md": (2, "Progress Dashboard"),
    "GenAI_Interview_QA.md": (3, "GenAI Interview Q&A"),
    "Forward_Deployed_Engineer_Interview_QA.md": (4, "FDE Interview Q&A"),
    "FDE_Coding_Interview_Prep.md": (5, "FDE Coding Prep"),
    "FDE_LiveCoding_Scenarios_Prep.md": (6, "FDE Live-Coding & Scenarios"),
    "Interview_Prep_Google_Cloud_Delivery_Lead.md": (7, "Cloud Delivery Lead Prep"),
    # Per-technology / role advanced & scenario-based Q&A.
    "AI_Engineer_Interview_QA.md": (8, "AI Engineer Interview Q&A"),
    "Agents_Interview_QA.md": (9, "Agentic AI / Agents Interview Q&A"),
    "LangChain_LangGraph_Interview_QA.md": (10, "LangChain / LangGraph Interview Q&A"),
    "MCP_Interview_QA.md": (11, "MCP Interview Q&A"),
    "SQL_Interview_QA.md": (12, "SQL Interview Q&A"),
    "DataEngineering_Interview_QA.md": (13, "Data Engineering Interview Q&A"),
    "Snowflake_Interview_QA.md": (14, "Snowflake Interview Q&A"),
    "Databricks_Interview_QA.md": (15, "Databricks Interview Q&A"),
    "dbt_Interview_QA.md": (16, "dbt Interview Q&A"),
    "Python_Interview_QA.md": (17, "Python Interview Q&A"),
    "AWS_Interview_QA.md": (18, "AWS Interview Q&A"),
    "DevOps_Interview_QA.md": (19, "DevOps Interview Q&A"),
    "Behavioral_STAR_Interview_QA.md": (20, "Behavioral / STAR Interview Q&A"),
    # Flagship interview-training exercises.
    "Interview_Requirements_to_Production.md": (21, "Requirements → Production"),
    "Interview_Production_Incidents.md": (22, "Production Incident Interviews"),
    "Interview_Why_Chains.md": (23, "The Interviewer Keeps Asking Why"),
    "Interview_Level_Comparison.md": (24, "Senior / Staff / Principal / FDE"),
    "Interview_Master_Simulator.md": (25, "Master Interview Simulator"),
    "Interview_Cheat_Sheets.md": (26, "Master Cheat Sheets"),
    "Interview_30_Day_Plan.md": (27, "30-Day Prep Plan"),
}


def categorize(title: str, rel_dest: str) -> str:
    hay = f"{title} {rel_dest}".lower()
    for name, _icon, keywords in CATEGORIES:
        if any(kw in hay for kw in keywords):
            return name
    return "More"


# ---------------------------------------------------------------------------
# Map course modules -> GenAI topic folders (under content/GenAI-Topics/<slug>)
# ---------------------------------------------------------------------------

# module title fragment -> topic slug (a module can be the "related module" for
# multiple topics; RAG covers vector DBs too, handled in inject_related_modules)
MODULE_TO_TOPIC = {
    "PROMPT-ENGINEERING": "prompt-engineering",
    "RAG": "rag",
    "LANGCHAIN": "langchain",
    "LANG-GRAPH": "langgraph",
    "LANGGRAPH": "langgraph",
    "MCP": "mcp",
    "BEDROCK": "bedrock",
    "AGENTCORE": "agentcore",
    "GRAPHDB": "graph-db",
    "GRAPH-DB": "graph-db",
}

# Topic (slug, display, icon, one-line description), in nav order.
TOPICS: list[tuple[str, str, str, str]] = [
    ("llm-fundamentals", "LLM Fundamentals", ":material-school:",
     "Tokens, sampling, embeddings, context windows, fine-tune vs RAG."),
    ("ffnn", "Feed-Forward Networks (FFNN)", ":material-graph-outline:",
     "Neurons, activations, backpropagation — and the FFN inside every transformer."),
    ("prompt-engineering", "Prompt Engineering", ":material-text-box-edit:",
     "Patterns for reliable LLM output: few-shot, CoT, structured output."),
    ("context-engineering", "Context Engineering", ":material-window-restore:",
     "Managing the context window: memory, compaction, retrieval budgets."),
    ("rag", "RAG", ":material-database-search:",
     "Ground models in your data: chunking, embeddings, retrieval."),
    ("chunking", "Chunking for RAG", ":material-content-cut:",
     "Split documents so retrieval can find the right passage: strategy, size, overlap, metadata."),
    ("retrieval-tuning", "Retrieval Tuning", ":material-tune:",
     "Top-K, filtering vs reranking — getting retrieval right."),
    ("embeddings", "Embedding Models", ":material-dots-hexagon:",
     "Choosing and using embedding models; MTEB, dimensions."),
    ("vector-db", "Vector DB", ":material-vector-triangle:",
     "Embeddings, indexes (HNSW/IVF), similarity search."),
    ("graph-db", "Graph DB", ":material-graph-outline:",
     "Knowledge graphs, Cypher/Gremlin, and GraphRAG."),
    ("langchain", "LangChain", ":material-link-variant:",
     "Chains, tools, memory, and retrievers for LLM apps."),
    ("langgraph", "LangGraph", ":material-graph:",
     "Stateful, multi-step agent workflows as graphs."),
    ("mcp", "MCP (learn)", ":material-connection:",
     "Model Context Protocol: connect LLMs to tools and data."),
    ("agent-architecture", "Agent Architecture", ":material-layers-triple:",
     "The seven layers of an agent, from input to feedback, step by step."),
    ("agent-engineering", "Agent Engineering", ":material-robot-industrial:",
     "Agent patterns, tool design, multi-agent, reliability."),
    ("agent-principles", "Building Agents — Deep Dive", ":material-robot-industrial:",
     "Principles + patterns with code, trade-offs, and anti-patterns."),
    ("a2a", "A2A Communication", ":material-account-switch:",
     "Agent-to-agent coordination; MCP vs A2A."),
    ("agentcore", "AgentCore", ":material-account-cog:",
     "Build, deploy, and govern autonomous agents (AWS)."),
    ("bedrock", "Bedrock", ":material-aws:",
     "AWS managed foundation models, knowledge bases, guardrails."),
    ("observability", "Observability & Eval", ":material-chart-line:",
     "Tracing, LLM-as-judge, metrics, guardrails, monitoring."),
    ("evals", "AI Evals (Theory)", ":material-clipboard-check-outline:",
     "Error analysis, binary checks, golden and held-out sets, judge validation."),
    ("tracing", "Tracing in Practice", ":material-map-marker-path:",
     "Find the step that broke: traces, runs, slow, costly and made-up answers."),
    ("reliability", "Reliability & Distributed Systems", ":material-shield-refresh:",
     "Retries, circuit breakers, idempotency, and AI failure modes."),
    ("ai-lifecycle", "SDLC vs AI Lifecycle", ":material-sync:",
     "Traditional, AI and AI-powered apps: how each is built, tested and run."),
    ("llmops", "LLMOps / Deployment", ":material-cog-sync:",
     "Serving, scaling, caching, cost, and lifecycle."),
    ("kubernetes", "Kubernetes & Containers", ":material-kubernetes:",
     "Docker, pods, autoscaling, and serving models / GPUs."),
    ("devops-ai", "DevOps for AI", ":material-infinity:",
     "CI/CD, IaC, Kiro-assisted dev + Jenkins, canary/rollback."),
    ("cost-optimization", "Cost Optimization", ":material-cash-multiple:",
     "Cut LLM cost: routing, caching, budgeting, right-sizing."),
    ("trends", "Trends & Market (2026)", ":material-trending-up:",
     "Current models, agent protocols, RAG patterns, and the hiring market."),
    ("agent-diagrams", "Agentic AI in 7 Diagrams", ":material-sitemap:",
     "The agent stack as seven diagrams: harness, context, tools, memory, guardrails, evals, tracing."),
    ("ai-economics", "AI Economics", ":material-cash:",
     "What AI systems cost to run, and where the money goes."),
    ("free-courses", "Free Courses, in Order", ":material-school-outline:",
     "Free courses worth taking, sequenced."),
]

# Authored project/case-study pages under content/Projects/<slug>/index.md
# (slug, display, icon, description).
PROJECTS_AUTHORED: list[tuple[str, str, str, str]] = [
    ("data-migration", "Data Migration (Oracle to Snowflake)",
     ":material-database-import:",
     "DMS to S3 to Snowpipe to CDC merge, secure views, SOX validation."),
]

# Code projects rendered as pages with each source file embedded inline.
# (slug, display, icon, description, source folder, glob patterns to embed)
CODE_PROJECTS: list[tuple[str, str, str, str, Path, tuple[str, ...]]] = [
    ("genai-poc", "GenAI POC (LangChain & LangGraph)",
     ":material-language-python:",
     "8 runnable scripts: LLM calls, RAG, LangGraph agents, multi-agent.",
     SITE_ROOT / "personal-docs" / "genai-poc",
     ("*.py", "requirements.txt", ".env.example")),
]


# Authored Documentation pages under content/Documentation/<slug>/index.md
# (slug, display, icon, description), in nav order.
DOCUMENTATION: list[tuple[str, str, str, str]] = [
    ("architecture-overview", "Architecture Overview", ":material-sitemap:",
     "How the pieces fit into a full GenAI application."),
    ("rag-flow", "RAG Flow", ":material-database-search:",
     "End-to-end retrieval-augmented generation, step by step."),
    ("agent-workflow", "Agent Workflow", ":material-robot:",
     "The plan-act-observe loop and control patterns."),
    ("model-selection", "Model Selection Guide", ":material-select-compare:",
     "Choosing the right model for cost, quality, latency."),
    ("prompt-best-practices", "Prompt Best Practices", ":material-text-box-check:",
     "Reliable prompting patterns and anti-patterns."),
    ("security-governance", "Security & Governance", ":material-shield-lock:",
     "Guardrails, data protection, and safe GenAI."),
    ("troubleshooting", "Troubleshooting (reference)", ":material-wrench:",
     "Common failures and how to diagnose them."),
    ("faq", "FAQ", ":material-help-circle:",
     "Quick answers to common questions."),
]

# Authored Setup Guides under content/Setup-Guides/<slug>/index.md.
SETUP_GUIDES: list[tuple[str, str, str, str]] = [
    ("local-environment", "Local Environment", ":material-laptop:",
     "Python, venv, keys, project layout."),
    ("llm-access", "LLM Access", ":material-brain:",
     "Bedrock, OpenAI, or local Ollama — first call."),
    ("vector-db-setup", "Vector DB Setup", ":material-vector-triangle:",
     "Stand up pgvector / Chroma / FAISS."),
    ("first-rag", "First RAG App", ":material-database-search:",
     "Ingest docs, retrieve, answer with citations."),
    ("first-agent", "First Agent", ":material-robot:",
     "A tool-using agent loop, step by step."),
]

# Authored Enterprise pages under content/Enterprise/<slug>/index.md.
ENTERPRISE: list[tuple[str, str, str, str]] = [
    ("security-architecture", "Security Architecture", ":material-security:",
     "End-to-end security for GenAI systems."),
    ("rbac", "RBAC Model", ":material-account-key:",
     "Roles, permissions, and least privilege."),
    ("audit-logging", "Audit Logging", ":material-file-document-multiple:",
     "What to log and how, for accountability."),
    ("monitoring", "Monitoring & Observability", ":material-monitor-dashboard:",
     "Metrics, tracing, alerting for LLM apps."),
    ("compliance", "Compliance", ":material-scale-balance:",
     "GDPR, SOC 2, and regulated-industry considerations."),
    ("reference-architectures", "Reference Architectures",
     ":material-cloud-braces:",
     "AWS, Azure, GCP, and Snowflake blueprints."),
]


# Technology (slug, display, icon, one-line description), in nav order.
TECHNOLOGIES: list[tuple[str, str, str, str]] = [
    ("snowflake", "Snowflake (learn)", ":material-snowflake:",
     "Warehousing, SQL, Cortex AI, performance, and governance."),
    ("databricks", "Databricks (learn)", ":material-database:",
     "Lakehouse, Spark, Delta, Unity Catalog, Mosaic AI."),
    ("dbt", "dbt (learn)", ":material-cube-outline:",
     "Models, tests, sources, macros — analytics engineering."),
    ("fastapi", "FastAPI (learn)", ":material-lightning-bolt:",
     "Python APIs: async, Pydantic, serving GenAI endpoints."),
]


def topic_for_module(title: str) -> str | None:
    upper = title.upper()
    for frag, slug in MODULE_TO_TOPIC.items():
        if frag in upper:
            return slug
    return None


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def is_excluded(path: Path) -> bool:
    return any(part in EXCLUDE_DIR_NAMES for part in path.parts)


def first_heading(md_path: Path) -> str:
    try:
        with md_path.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                m = re.match(r"^\s{0,3}#{1,2}\s+(.*\S)\s*$", line)
                if m:
                    return m.group(1).strip()
    except OSError:
        pass
    return md_path.stem.replace("_", " ").replace("-", " ").strip()


def module_title(name: str) -> str:
    return re.sub(r"-\d{8}T\d{6}Z-\d+-\d+$", "", name)


def module_slug(title: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower() or "module"


def should_catalog_module(name: str) -> bool:
    upper = name.upper()
    return not any(frag in upper for frag in EXCLUDE_MODULE_FRAGMENTS)


def human_size(num: int) -> str:
    size = float(num)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024 or unit == "GB":
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024
    return f"{num} B"


def nav_label(title: str) -> str:
    """Clean a title for a YAML nav label; quote if it has special chars."""
    label = re.sub(r"^[^\w(]+", "", title).strip() or title.strip()
    if any(c in label for c in ":#{}[],&*!|>'\"%@`"):
        label = '"' + label.replace('"', "'") + '"'
    return label


EXT_LABELS = {
    ".pdf": "PDFs", ".docx": "Word documents", ".doc": "Word documents",
    ".pptx": "Slide decks", ".ppt": "Slide decks",
    ".ipynb": "Jupyter notebooks", ".py": "Python scripts", ".md": "Markdown",
    ".html": "HTML", ".htm": "HTML", ".txt": "Text files", ".csv": "CSV data",
    ".json": "JSON", ".jpg": "Images", ".jpeg": "Images", ".png": "Images",
    ".gif": "Images", ".drawio": "Diagrams", ".zip": "Nested archives",
}


# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------

def clean_generated() -> None:
    """Remove generated markdown but PRESERVE hand-maintained assets and the
    expensive Course-Modules/files/ tree (so the incremental copy can skip it —
    otherwise every sync re-reads ~470 MB from OneDrive)."""
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    modules_dir = DOCS_DIR / MODULES_SECTION
    for child in DOCS_DIR.iterdir():
        if child.name in KEEP_IN_DOCS:
            continue
        if child == modules_dir and child.is_dir():
            # If there's no external source to regenerate module pages from
            # (e.g. the public CI build), preserve the committed Course-Modules
            # pages entirely — deleting them would lose content we can't rebuild.
            if not EXTRACTED_DIR.exists():
                continue
            # Otherwise delete only the generated .md catalog pages; keep files/.
            for sub in child.iterdir():
                if sub.name == "files":
                    continue
                if sub.is_dir():
                    shutil.rmtree(sub, ignore_errors=True)
                else:
                    sub.unlink(missing_ok=True)
            continue
        if child.is_dir():
            shutil.rmtree(child, ignore_errors=True)
        else:
            child.unlink(missing_ok=True)


def copy_authored_content() -> None:
    """Copy content/ verbatim into docs/ (Technologies, GenAI-Topics, ...)."""
    if not CONTENT_DIR.exists():
        print(f"WARNING: content folder not found: {CONTENT_DIR}")
        return
    for item in CONTENT_DIR.iterdir():
        dest = DOCS_DIR / item.name
        if item.is_dir():
            shutil.copytree(item, dest, dirs_exist_ok=True)
        else:
            shutil.copy2(item, dest)
    _neutralize_missing_module_links()


def _neutralize_missing_module_links() -> None:
    """Turn links to Course-Modules pages into plain text when those pages are
    absent from the build (e.g. the public build without the external module
    source). Keeps the link label, drops the dead target — no broken links, and
    the source content/ files are left untouched.
    """
    modules_dir = DOCS_DIR / MODULES_SECTION
    # Regex for a markdown link whose target points at a Course-Modules page.
    link_re = re.compile(r"\[([^\]]+)\]\((?:\.\./)*" + re.escape(MODULES_SECTION)
                         + r"/([^)]+)\)")

    def repl(m: "re.Match[str]") -> str:
        label, target = m.group(1), m.group(2)
        # If the target module page exists in the build, keep the link as-is.
        target_path = modules_dir / target
        if target_path.exists():
            return m.group(0)
        return f"**{label}**"  # keep the name, drop the dead link

    for md in DOCS_DIR.rglob("*.md"):
        # Skip the module pages themselves.
        if MODULES_SECTION in md.parts:
            continue
        text = md.read_text(encoding="utf-8", errors="replace")
        new = link_re.sub(repl, text)
        if new != text:
            md.write_text(new, encoding="utf-8")


def sync_markdown() -> list[tuple[str, str, str]]:
    """Copy personal *.md into docs/. Returns (section, rel_dest, title)."""
    catalog: list[tuple[str, str, str]] = []
    for label, root in SOURCE_ROOTS:
        if not root.exists():
            print(f"WARNING: source root not found, skipping: {root}")
            continue
        for md in root.rglob("*.md"):
            rel = md.relative_to(root)
            if is_excluded(rel):
                continue
            if md.name in EXCLUDE_FILE_NAMES:
                print(f"EXCLUDED (confidential): {md.name}")
                continue
            dest = DOCS_DIR / label / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(md, dest)
            # Copy some pages but keep them OUT of the auto-catalog so they don't
            # get double-listed in nav/landing — they're placed explicitly
            # elsewhere (e.g. Pricing is a top-level nav item written by hand in
            # write_nav()).
            if md.name in COPY_NO_CATALOG:
                continue
            catalog.append((label, f"{label}/{rel.as_posix()}", first_heading(md)))
    return catalog


# File types we copy into the site so they can be opened from the browser.
# PDFs open inline; drawio downloads; notebooks are converted to HTML.
OPENABLE_EXTS = {".pdf", ".drawio", ".html", ".htm", ".txt", ".csv", ".png",
                 ".jpg", ".jpeg", ".gif", ".py", ".json",
                 # Office docs: browsers can't render these inline, but we copy
                 # + link them so clicking downloads the file.
                 ".docx", ".doc", ".pptx", ".ppt"}
# Big binary types we deliberately skip copying (still listed, not linked).
SKIP_COPY_EXTS = {".zip"}


def _convert_notebook(src: Path, dest_html: Path) -> bool:
    """Convert a .ipynb to standalone HTML via nbconvert. Returns success.

    Strips cell outputs and widget metadata that cause 'state' errors in
    nbconvert 7.x — this means the rendered notebook shows code + markdown but
    not the original run outputs. Better than not rendering at all.
    """
    try:
        from nbconvert import HTMLExporter
        import nbformat
        nb = nbformat.read(src, as_version=4)

        # Sanitize: clear outputs and problematic widget metadata so nbconvert
        # doesn't choke on 'state' keys.
        for cell in nb.get("cells", []):
            if cell.get("cell_type") == "code":
                cell["outputs"] = []
                cell["execution_count"] = None
            # Strip widget metadata from cell.metadata
            md = cell.get("metadata", {})
            for key in list(md.keys()):
                if key in ("widgets", "state", "jupyter"):
                    del md[key]

        # Also strip notebook-level widget state
        nb_meta = nb.get("metadata", {})
        nb_meta.pop("widgets", None)

        exporter = HTMLExporter()
        exporter.exclude_input_prompt = False
        body, _ = exporter.from_notebook_node(nb)
        dest_html.parent.mkdir(parents=True, exist_ok=True)
        dest_html.write_text(body, encoding="utf-8")
        return True
    except Exception as exc:  # noqa: BLE001 - best effort per notebook
        print(f"WARNING: notebook convert failed for {src.name}: {exc}")
        return False


def _discover_committed_modules() -> list[tuple[str, str, int, str | None]]:
    """Find module catalog pages already present in docs/Course-Modules/*.md
    (committed to the repo). Used when the external source isn't available so
    the modules still show up in nav / landing page and get published."""
    modules_dir = DOCS_DIR / MODULES_SECTION
    if not modules_dir.exists():
        return []
    files_root = modules_dir / "files"
    result: list[tuple[str, str, int, str | None]] = []
    for md in sorted(modules_dir.glob("*.md")):
        slug = md.stem
        title = first_heading(md) or slug.upper()
        # Count openable files under files/<slug>/ if present.
        slug_files = files_root / slug
        count = (sum(1 for f in slug_files.rglob("*") if f.is_file())
                 if slug_files.exists() else 0)
        result.append((title, f"{MODULES_SECTION}/{slug}.md", count,
                       topic_for_module(title)))
    return result


def build_module_pages() -> list[tuple[str, str, int, str | None]]:
    # Course-Modules are directory dumps of a third-party PAID training course
    # (DVS GenAI/AgenticAI Bootcamp). That material is licensed for personal use
    # only and must NOT be published or included in a paid product. Publishing is
    # disabled here so no module pages are generated, listed in nav, or counted
    # on the landing page. The source files remain private/local. See also the
    # removal of the DVS-derived Study Book from personal-docs/.
    return []


def _build_module_pages_unused() -> list[tuple[str, str, int, str | None]]:
    """One catalog page per extracted module, with openable file links.

    Copies openable files into docs/<MODULES_SECTION>/files/<slug>/... and
    converts notebooks to HTML so everything on the page can be opened.

    Returns (title, rel_dest, file_count, topic_slug_or_None).
    """
    if not EXTRACTED_DIR.exists():
        # No external module source (e.g. the public CI build). If module
        # catalog pages were committed to the repo previously, discover and
        # reuse them so the modules still appear in nav and get published.
        print(f"NOTE: extracted folder not found ({EXTRACTED_DIR}); "
              "using committed Course-Modules pages if present.")
        return _discover_committed_modules()

    modules_dir = DOCS_DIR / MODULES_SECTION
    files_root = modules_dir / "files"
    modules_dir.mkdir(parents=True, exist_ok=True)
    result: list[tuple[str, str, int, str | None]] = []

    folders = sorted(
        d for d in EXTRACTED_DIR.iterdir()
        if d.is_dir() and should_catalog_module(d.name)
    )
    for folder in folders:
        title = module_title(folder.name)
        slug = module_slug(title)
        files = [p for p in folder.rglob("*") if p.is_file()]
        if not files:
            continue

        # dest folder for this module's copied/converted assets
        asset_dir = files_root / slug

        # grouped: label -> list of (rel_path, size, link_or_None, note)
        grouped: dict[str, list[tuple[str, int, str | None, str]]] = {}
        for p in files:
            ext = p.suffix.lower()
            label = EXT_LABELS.get(ext, "Other files")
            try:
                size = p.stat().st_size
            except OSError:
                size = 0
            rel = p.relative_to(folder).as_posix()
            link: str | None = None
            note = ""

            # use_directory_urls is off, so the module page is at
            # Course-Modules/<slug>.html and links resolve as files/<slug>/...
            if ext == ".ipynb":
                out = asset_dir / (Path(rel).with_suffix(".html"))
                # Incremental: only convert if the HTML isn't already there.
                if out.exists() or _convert_notebook(p, out):
                    link = f"files/{slug}/{Path(rel).with_suffix('.html').as_posix()}"
                    note = "rendered notebook"
            elif ext in OPENABLE_EXTS:
                out = asset_dir / rel
                out.parent.mkdir(parents=True, exist_ok=True)
                try:
                    # Incremental copy: skip if dest exists with the same size.
                    if not (out.exists() and out.stat().st_size == size):
                        shutil.copy2(p, out)
                    link = f"files/{slug}/{rel}"
                    if ext == ".pdf":
                        note = "opens in browser"
                    elif ext in (".drawio", ".docx", ".doc", ".pptx", ".ppt"):
                        note = "download"
                except OSError as exc:
                    print(f"WARNING: copy failed for {p.name}: {exc}")
            # SKIP_COPY_EXTS and anything else: listed but not linked.

            grouped.setdefault(label, []).append((rel, size, link, note))

        lines = [
            f"# {title}",
            "",
            f"Source folder: `extracted/{folder.name}`",
            "",
            f"**{len(files)} files.** PDFs open in the browser, notebooks are "
            "rendered as pages, and diagrams download. Word/PowerPoint files are "
            "listed for reference (open them from the source folder).",
            "",
        ]
        for label in sorted(grouped):
            items = sorted(grouped[label], key=lambda t: t[0].lower())
            lines.append(f"## {label} ({len(items)})")
            lines.append("")
            for rel, size, link, note in items:
                name = Path(rel).name
                suffix = f" — {note}" if note else ""
                if link:
                    lines.append(f"- [{name}]({link}) — {human_size(size)}{suffix}")
                else:
                    lines.append(f"- `{name}` — {human_size(size)}{suffix}")
            lines.append("")

        (modules_dir / f"{slug}.md").write_text("\n".join(lines), encoding="utf-8")
        result.append(
            (title, f"{MODULES_SECTION}/{slug}.md", len(files), topic_for_module(title))
        )
    return result


# Map file extension -> markdown code-fence language for syntax highlighting.
_LANG = {".py": "python", ".txt": "text", ".env": "bash", ".example": "bash",
         ".sh": "bash", ".sql": "sql", ".yaml": "yaml", ".yml": "yaml",
         ".json": "json", ".md": "markdown"}


def build_code_project_pages() -> None:
    """Render each configured code project into a page under docs/Projects/<slug>/
    with every source file embedded inline as a highlighted, copyable code block."""
    for slug, display, _icon, desc, folder, patterns in CODE_PROJECTS:
        if not folder.exists():
            print(f"WARNING: code project not found, skipping: {folder}")
            continue

        # Collect matching files, sorted by name (so 01_, 02_, ... order).
        files: list[Path] = []
        for pat in patterns:
            files.extend(folder.glob(pat))
        files = sorted(set(files), key=lambda p: p.name.lower())

        lines = [f"# {display}", "", desc, "",
                 f"Source folder: `{folder}`", ""]

        # Embed the README first if present (as-is), then the code files.
        readme = folder / "README.md"
        if readme.exists():
            lines += ["## Overview", "",
                      readme.read_text(encoding="utf-8", errors="replace").strip(),
                      ""]

        lines += ["## Source files", "",
                  "Each script below is shown inline — read it here or copy it "
                  "with the button in the top-right of the block.", ""]

        for f in files:
            if f.name.lower() == "readme.md":
                continue
            lang = _LANG.get(f.suffix.lower(), "text")
            try:
                code = f.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            lines.append(f"### {f.name}")
            lines.append("")
            lines.append(f"```{lang} title=\"{f.name}\"")
            lines.append(code.rstrip("\n"))
            lines.append("```")
            lines.append("")

        dest = DOCS_DIR / "Projects" / slug / "index.md"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text("\n".join(lines), encoding="utf-8")


def inject_related_modules(modules: list[tuple[str, str, int, str | None]]) -> None:
    """Replace <!-- RELATED-MODULE --> in each topic page with a link to its module."""
    by_topic: dict[str, list[tuple[str, str, int]]] = {}
    for title, rel_dest, count, slug in modules:
        if slug:
            by_topic.setdefault(slug, []).append((title, rel_dest, count))

    for slug, _display, _icon, _desc in TOPICS:
        page = DOCS_DIR / "GenAI-Topics" / slug / "index.md"
        if not page.exists():
            continue
        text = page.read_text(encoding="utf-8")
        mods = by_topic.get(slug, [])
        if mods:
            block_lines = ["!!! tip \"Related course module\""]
            for title, rel_dest, count in mods:
                # link is relative to this topic page (docs/GenAI-Topics/<slug>/)
                rel = "../../" + rel_dest
                block_lines.append(f"    - [{title}]({rel}) — {count} files")
            block = "\n".join(block_lines)
        else:
            block = ""
        text = text.replace("<!-- RELATED-MODULE -->", block)
        page.write_text(text, encoding="utf-8")


# ---------------------------------------------------------------------------
# Landing page (card grid)
# ---------------------------------------------------------------------------

def _bucketize(md_catalog):
    buckets: dict[str, list[tuple[str, str]]] = {}
    for _section, rel_dest, title in md_catalog:
        buckets.setdefault(categorize(title, rel_dest), []).append((rel_dest, title))
    return buckets


def _module_sort_key(item):
    m = re.match(r"MODULE(\d+)", item[0].upper())
    return (0, int(m.group(1)), item[0].lower()) if m else (1, 0, item[0].lower())


ARROW = ":octicons-arrow-right-24:"


def _card(icon, title, link, desc="", meta="") -> str:
    """Build one Material 'card' with icon, linked title, divider, desc, CTA."""
    head = f"-   {icon}{{ .lg .middle }} __{title}__" if icon else f"-   __{title}__"
    parts = [head, "", "    ---", ""]
    if desc:
        parts += [f"    {desc}", ""]
    if meta:
        parts += [f'    <span class="card-meta">{meta}</span>', ""]
    parts.append(f"    [{ARROW} Open]({link})")
    return "\n".join(parts)


def _section(title_with_icon: str, intro: str, cards: list[str]) -> list[str]:
    out = [f"## {title_with_icon}", ""]
    if intro:
        out += [f"{intro}", ""]
    out += ['<div class="grid cards" markdown>', ""]
    out += cards
    out += ["", "</div>", ""]
    return out


def write_index(md_catalog, modules) -> None:
    # Study-library landing. The interactive product (analyze a job, check fit,
    # questions, defend, readiness) lives in the OfferReady app; this site is
    # the learning material behind it.
    app = "https://getofferready.app/"
    lines = [
        '<div class="or-hero or-library-home-hero" markdown>',
        "",
        "# OfferReady",
        "",
        '<p class="or-hero-eyebrow">Study library</p>',
        "",
        '<p class="home-hero"><strong>The concepts behind the questions.</strong> '
        "Deep-dive notes on GenAI, agents, data platforms, cloud and enterprise delivery. "
        "Numbered study paths and role-based interview guides show what to read next.</p>",
        "",
        '<p class="home-cta" markdown>'
        "[Start by role](Where-To-Start/index.md){ .md-button .md-button--primary }"
        # Plain spaces, not &nbsp;: on phones the buttons stack (flex column)
        # and a &nbsp; becomes a blank full-height row between them.
        " "
        "[Browse GenAI topics](GenAI-Topics/index.md){ .md-button }"
        " "
        f"[Open the OfferReady app]({app}){{ .md-button }}"
        "</p>",
        "",
        '<p class="or-home-stats">'
        "<span><strong>8</strong> role tracks</span>"
        "<span><strong>21</strong> numbered Learn steps</span>"
        "<span><strong>708</strong> interview questions</span>"
        "<span><strong>36</strong> topics</span>"
        "</p>",
        "",
        "</div>",
        "",
        "## Choose your learning route",
        "",
        "Start with the work you want to do. Each route takes you to the existing "
        "study pages, practical scenarios and interview preparation.",
        "",
        '<div class="grid cards or-learn-routes or-home-learning-routes" markdown>',
        "",
        "-   :material-robot-outline: __AI engineering & FDE__",
        "",
        "    Learn LLMs, RAG, agents, context engineering, safety and how to ship AI.",
        "",
        "    [21-step AI roadmap](GenAI-Topics/index.md#learn-build-ship-grow){ target=\"_self\" } · "
        "[FDE role track](Where-To-Start/index.md#ai-fde-forward-deployed-engineer){ target=\"_self\" }",
        "",
        "-   :material-database: __Data & cloud engineering__",
        "",
        "    Build and operate dependable data platforms, from pipelines to governed AI.",
        "",
        "    [Data & cloud](Technologies/index.md) · [Databricks](Technologies/databricks/index.md) · "
        "[Snowflake Cortex](Snowflake-Cortex/index.md) · [Fabric interview Q&A](Personal-SourceCode/Microsoft_Fabric_Interview_QA.md)",
        "",
        "-   :material-shield-check-outline: __Enterprise AI & architecture__",
        "",
        "    Move from business needs to secure architecture, integrations, deployment, "
        "evaluation and measurable outcomes.",
        "",
        "    [Enterprise delivery pathway](GenAI-Topics/index.md#enterprise-delivery-pathway){ target=\"_self\" } · "
        "[Enterprise & security](Enterprise/index.md)",
        "",
        "</div>",
        "",
        "## Start here — study in this order",
        "",
        "Three steps. Do them in number order; each one hands you to the next.",
        "",
        '<div class="grid cards or-steps" markdown>',
        "",
        "-   __1 · Pick your role__",
        "",
        "    ---",
        "",
        "    Eight tracks — AI, Data, FDE, Platform, Architect, EM, TPM, Product. "
        "Pick yours and follow its numbered list from 1 to the end.",
        "",
        f"    [{ARROW} Start by role](Where-To-Start/index.md)",
        "",
        "-   __2 · Learn the concepts__",
        "",
        "    ---",
        "",
        "    GenAI topics in 21 numbered steps: Learn, Build, Ship, Grow. "
        "One step at a time, one topic a week.",
        "",
        f"    [{ARROW} GenAI topics, Steps 1–21](GenAI-Topics/index.md)",
        "",
        "-   __3 · Practise for your job__",
        "",
        "    ---",
        "",
        "    Interview Guide role tracks and Q&A banks, then practise your "
        "real job in the app until your readiness score moves.",
        "",
        "    [" + ARROW + " Interview Guide](Personal-SourceCode/Interview_Guide_Overview.md)",
        "",
        "</div>",
        "",
        "## Not sure where to begin?",
        "",
        "Pick what fits you. Each link opens an ordered list of pages to read.",
        "",
        "| If you... | Start with |",
        "| --- | --- |",
        "| Have an interview in the next 2 weeks | [Your role guide and its 14-day plan](Where-To-Start/index.md#2-which-role) |",
        "| Have about a month | [Your role guide, then the 30-day plan](Where-To-Start/index.md#1-how-much-time-do-you-have) |",
        "| Are learning, no interview yet | [The core path for your role](Where-To-Start/index.md#2-which-role) |",
        "| Are new to GenAI | [New to GenAI, Steps 1–6](Where-To-Start/index.md#new-to-genai) |",
        "",
        "## What's in the library",
        "",
        "One section per need. Open one, follow its numbers.",
        "",
        '<div class="grid cards" markdown>',
        "",
        _card(":material-robot-outline:", "GenAI topics", "GenAI-Topics/index.md",
              "LLMs, prompts, RAG, agents, MCP, evals and LLMOps — 21 numbered steps."),
        "",
        _card(":material-database-outline:", "Data & cloud tech", "Technologies/index.md",
              "Snowflake, Databricks, dbt, FastAPI and the data and serving stack."),
        "",
        _card(":material-snowflake:", "Snowflake hub", "Snowflake/index.md",
              "Every Snowflake page in reading order: learn, Cortex, Q&A, scenarios."),
        "",
        _card(":material-brain:", "Snowflake Cortex", "Snowflake-Cortex/index.md",
              "Cortex Agents, Analyst, Search, AI Functions, security, cost, mock."),
        "",
        _card(":material-shield-outline:", "Enterprise & security", "Enterprise/index.md",
              "Enterprise architecture, AI security, identity and API security."),
        "",
        _card(":material-tools:", "Setup guides & case studies", "Setup-Guides/index.md",
              "Hands-on setup, projects, case studies and labs. "
              "[Case studies](Case-Studies/index.md)"),
        "",
        _card(":material-clipboard-list-outline:", "Interview prep",
              "Personal-SourceCode/Interview_Guide_Overview.md",
              "Role tracks, Q&A banks, system design, coding, behavioral, 30-day plan."),
        "",
        "</div>",
        "",
        "## Practice with your own job",
        "",
        "Studying is half of it. In the **OfferReady app** you paste a real job "
        "description, see where you fall short, get questions for that job, and "
        "practice defending your decisions until your readiness score moves.",
        "",
        '<p class="home-cta" markdown>'
        f"[Open the OfferReady app]({app}){{ .md-button .md-button--primary }}"
        "</p>",
        "",
    ]

    (DOCS_DIR / "index.md").write_text("\n".join(lines), encoding="utf-8")


def _retired_homepage_sections_unused():
    """Retired homepage content (removed from the home path in the homepage
    cleanup). This content remains reachable via the left-nav tabs; it is kept
    here only for reference and is never rendered. Not called anywhere."""
    return [
        "## What's inside",
        "",
        "The left menu follows the study journey. Pick the section that matches "
        "what you're doing right now.",
        "",
        "| Tab | You'll find | Best for |",
        "| --- | --- | --- |",
        "| **Learn** | GenAI foundations, data & cloud tech, Snowflake Cortex, reference docs, security | Understanding concepts end to end |",
        "| **Build** | Setup guides, projects & POCs, case studies, hands-on labs | Doing the work |",
        "| **Interview Prep** | Q&A banks, mock simulators, cheat sheets, 30-day plan | Getting interview-ready |",
        "| **Study Guide** | One original end-to-end guide, fundamentals to production | Structured start-to-finish study |",
        "",
        "Plus a local **retrieval agent** for cited answers over this knowledge "
        "base (`python ask.py \"...\"`).",
        "",
        "## Sample questions to explore",
        "",
        "Try these in the agent (`python ask.py \"...\"`) or as study prompts:",
        "",
        "!!! tip \"Foundations\"",
        "    - \"Explain tokens, temperature, and top-p.\"",
        "    - \"When should I use RAG vs fine-tuning?\"",
        "    - \"What is context engineering and why does it matter?\"",
        "",
        "!!! tip \"Retrieval & agents\"",
        "    - \"Top-K retrieval vs reranking — what's the difference?\"",
        "    - \"Design a production agent that can take actions safely.\"",
        "    - \"How does MCP differ from function calling?\"",
        "",
        "!!! tip \"Data & cloud\"",
        "    - \"Explain Snowflake Cortex Analyst vs Cortex Search.\"",
        "    - \"Diagnose data skew in a Spark job.\"",
        "    - \"Design an Oracle → Snowflake migration with CDC.\"",
        "",
    ]

# ---------------------------------------------------------------------------
# Nav (rewrites mkdocs.yml between markers), with section icons
# ---------------------------------------------------------------------------

APP_URL = "https://getofferready.app/"


# Help Center pages, in reading order (files under content/Help/).
HELP_PAGES = [
    ("index.md", "Help Center"),
    ("getting-started.md", "Getting started"),
    ("step-by-step.md", "Step by step"),
    ("jobs.md", "Jobs and your resume"),
    ("practice.md", "Practice"),
    ("coach.md", "AI Interview Coach"),
    ("mock-interviews.md", "Mock interviews"),
    ("readiness.md", "Readiness"),
    ("after-the-interview.md", "After the interview"),
    ("account-billing.md", "Plans and billing"),
    ("your-data.md", "Your data and sync"),
    ("get-the-app.md", "Get the app"),
    ("troubleshooting.md", "Troubleshooting (app)"),
]


def write_nav(md_catalog, modules) -> None:
    if not MKDOCS_YML.exists():
        return
    buckets = _bucketize(md_catalog)

    # Nav is grouped into intent-based top-level buckets so it reads as a study
    # journey (with navigation.tabs, each of these becomes a tab):
    #   Home · Start Here · LEARN · BUILD · INTERVIEW PREP · STUDY GUIDE
    # Indentation levels:
    #   "  - Tab:"            (2 spaces)  top-level tab / group
    #   "      - Section:"    (6 spaces)  a section inside a group
    #   "          - Page"    (10 spaces) a page inside a section
    nav = ["nav:", "  - Home: index.md", "  - Start by role: Where-To-Start/index.md"]
    # STUDY LIBRARY ONLY. The interactive product (Analyze, My Jobs, Check My
    # Fit, Questions, Defend, Dashboard, Practice, Mock Interview, Account)
    # moved to the OfferReady app (klnjoy/offerready-app). Its old pages here
    # are redirect stubs so existing links keep working; they are not in nav.
    # Top level reads: Home · Start by role · Learn · Build · Interview Prep · Help ·
    # Open the app.
    # ----- LEARN --------------------------------------------------------------
    nav.append("  - Learn:")

    # Foundations (GenAI Topics)
    nav.append("      - Foundations:")
    nav.append("          - Foundations overview: GenAI-Topics/index.md")
    for slug, display, _icon, _desc in TOPICS:
        nav.append(f"          - {nav_label(display)}: GenAI-Topics/{slug}/index.md")

    # Data & Cloud Tech (Technologies)
    nav.append("      - Data & Cloud Tech:")
    nav.append("          - Data & cloud overview: Technologies/index.md")
    for slug, display, _icon, _desc in TECHNOLOGIES:
        nav.append(f"          - {nav_label(display)}: Technologies/{slug}/index.md")

    # Snowflake hub: one entry point linking learn / Cortex / Q&A / scenarios.
    if (DOCS_DIR / "Snowflake" / "index.md").exists():
        nav.append("      - Snowflake hub: Snowflake/index.md")

    # Snowflake Cortex — deep AI & Agents dive (kept near the data/AI material).
    if (DOCS_DIR / "Snowflake-Cortex" / "index.md").exists():
        cortex_pages = [
            ("Cortex Agents — Deep Dive", "Snowflake-Cortex/agents.md"),
            ("Analyst, Semantic Models & Search (RAG)",
             "Snowflake-Cortex/analyst-search-rag.md"),
            ("Cortex AI Functions & Agents API (reference)",
             "Snowflake-Cortex/aisql-functions-api.md"),
            ("Security, Cost & Observability",
             "Snowflake-Cortex/governance-cost-observability.md"),
            ("System Design + Mock Interview",
             "Snowflake-Cortex/system-design-mock.md"),
            ("Cheat Sheet + 30-Day Ramp",
             "Snowflake-Cortex/cheat-sheet-30-day.md"),
        ]
        nav.append("      - Snowflake Cortex:")
        nav.append("          - Cortex overview: Snowflake-Cortex/index.md")
        for label, rel in cortex_pages:
            if (DOCS_DIR / rel).exists():
                nav.append(f"          - {nav_label(label)}: {rel}")

    # Reference (Documentation) folded under Learn as a reference group at the
    # end of the foundations material; URLs unchanged.
    nav.append("      - Reference:")
    nav.append("          - Reference overview: Documentation/index.md")
    for slug, display, _icon, _desc in DOCUMENTATION:
        nav.append(f"          - {nav_label(display)}: Documentation/{slug}/index.md")

    # Complete Study Guide demoted from its own tab into Learn.
    study_entries = sorted(buckets.get("Study Guide", []), key=lambda e: e[1].lower())
    for rel_dest, _title in study_entries:
        nav.append(f"      - Complete Study Guide: {rel_dest}")

    # Enterprise & Security (Enterprise section + AI Security dive)
    nav.append("      - Enterprise & Security:")
    nav.append("          - Enterprise overview: Enterprise/index.md")
    for slug, display, _icon, _desc in ENTERPRISE:
        nav.append(f"          - {nav_label(display)}: Enterprise/{slug}/index.md")
    if (DOCS_DIR / "AI-Security" / "index.md").exists():
        nav.append("          - AI Security:")
        nav.append("              - AI Security (LLM/Agent threats): AI-Security/index.md")
        ai_sec_pages = [
            ("Enterprise Identity & API Security (OAuth/OIDC/SAML)",
             "AI-Security/identity-api-security.md"),
            ("AgentCore Identity & Gateway",
             "AI-Security/agentcore-identity-gateway.md"),
        ]
        for label, rel in ai_sec_pages:
            if (DOCS_DIR / rel).exists():
                nav.append(f"              - {nav_label(label)}: {rel}")

    # ----- BUILD --------------------------------------------------------------
    nav.append("  - Build:")

    # Setup Guides
    nav.append("      - Setup Guides:")
    nav.append("          - Setup guides overview: Setup-Guides/index.md")
    for slug, display, _icon, _desc in SETUP_GUIDES:
        nav.append(f"          - {nav_label(display)}: Setup-Guides/{slug}/index.md")

    # Projects & POCs (authored + code projects + procurement architecture case)
    # Path_Technical_Program_Manager matches the "Project" keyword but its one
    # canonical home is Interview Prep > Role tracks; never list it here.
    projects_entries = sorted(
        (e for e in buckets.get("Projects & POCs", [])
         if Path(e[0]).name != "Path_Technical_Program_Manager.md"),
        key=lambda e: e[1].lower())
    nav.append("      - Projects & POCs:")
    for slug, display, _icon2, _desc in PROJECTS_AUTHORED:
        nav.append(f"          - {nav_label(display)}: Projects/{slug}/index.md")
    for c_slug, c_disp, _ci, _cd, _f, _p in CODE_PROJECTS:
        nav.append(f"          - {nav_label(c_disp)}: Projects/{c_slug}/index.md")
    for rel_dest, title in projects_entries:
        nav.append(f"          - {nav_label(title)}: {rel_dest}")

    # Labs & Projects: case studies + hands-on labs + practice labs + portfolio
    # in one section (was four singleton sections).
    nav.append("      - Labs & Projects:")
    if (DOCS_DIR / "Case-Studies" / "index.md").exists():
        nav.append("          - Case Studies: Case-Studies/index.md")
    if (DOCS_DIR / "Labs" / "index.md").exists():
        nav.append("          - Hands-on Labs: Labs/index.md")
    if (DOCS_DIR / "Projects" / "portfolio" / "index.md").exists():
        nav.append("          - Portfolio Projects: Projects/portfolio/index.md")

    # Practice Labs — hands-on "doing" content (kept out of the auto-catalog via
    # COPY_NO_CATALOG so they aren't double-listed).
    lab_pages = [
        ("Scenario Drills (Data & GenAI)", "Personal-SourceCode/Lab_Scenario_Drills.md"),
        ("Live-Coding Drills", "Personal-SourceCode/Lab_LiveCoding_Drills.md"),
        ("Hackathon Build Challenges", "Personal-SourceCode/Lab_Hackathon_Builds.md"),
    ]
    existing_labs = [(t, p) for (t, p) in lab_pages if (DOCS_DIR / p).exists()]
    for title, rel in existing_labs:
        nav.append(f"          - {nav_label(title)}: {rel}")

    # ----- INTERVIEW PREP -----------------------------------------------------
    # Organized as a career-level experience rather than a flat Q&A list:
    #   Start Here (bare index) · By Level · Technical Deep Dive ·
    #   System Design & Scenarios · Coding · Behavioral · Simulators & Plans
    # Grouping is by filename so it stays robust if titles change. Any interview
    # page not explicitly placed fails validate_nav_coverage() (no junk drawer).
    interview_entries = buckets.get("Interview Guide", [])
    if interview_entries:
        P = "Personal-SourceCode/"
        # base filename -> display label (label overrides NAV_LABEL_OVERRIDES here)
        # Phase 1 organization: Role tracks (guide -> Q&A -> role landing, one
        # subsection per role) merge the old Role guides + By Level & Role;
        # Technical Deep Dive is grouped AI / Data / Platform / Leadership and
        # absorbs the old "More Q&A" drawer. One canonical home per page.
        # Entry = (base filename or docs-relative path, label).
        groups = [
            ("Role tracks", [
                ("AI Engineer", [
                    ("Path_AI_Engineer.md", "AI Engineer guide"),
                    ("AI_Engineer_Interview_QA.md", "AI Engineer Q&A"),
                    ("For/ai-engineers/index.md", "For AI Engineers"),
                ]),
                ("Data Engineer", [
                    ("Path_Data_Platform.md", "Data Platform guide"),
                    ("DataEngineering_Interview_QA.md", "Data Engineering Q&A"),
                    ("For/data-engineers/index.md", "For Data Engineers"),
                ]),
                ("Forward Deployed Engineer", [
                    ("Path_FDE.md", "FDE guide"),
                    ("Forward_Deployed_Engineer_Interview_QA.md", "FDE Q&A"),
                    ("FDE_Customer_Interview_QA.md", "FDE Customer Q&A"),
                    ("For/forward-deployed-engineers/index.md", "For FDEs"),
                ]),
                ("AI Platform", [
                    ("Path_AI_Platform_Engineer.md", "AI Platform guide"),
                    ("ML_AI_Platform_Interview_QA.md", "ML / AI Platform Q&A"),
                    ("For/platform-engineers/index.md", "For Platform Engineers"),
                ]),
                ("Architect / Staff", [
                    ("Path_Staff_Principal_Architect.md", "Staff / Principal Architect guide"),
                    ("Architecture_Interview_QA.md", "Architecture Q&A"),
                    ("Interview_Level_Comparison.md", "Senior / Staff / Principal levels"),
                    ("For/architects/index.md", "For Architects"),
                    ("For/staff-engineers/index.md", "For Staff Engineers"),
                ]),
                ("Engineering Manager", [
                    ("Path_Engineering_Manager.md", "Engineering Manager guide"),
                    ("Engineering_Manager_Interview_QA.md", "Engineering Manager Q&A"),
                ]),
                ("Program, Agile & Product", [
                    ("Path_Technical_Program_Manager.md", "Program & Project Manager guide"),
                    ("TPM_Interview_QA.md", "Program & Project Manager Q&A"),
                    ("Path_Agile_Coach_Scrum_Master.md", "Agile Coach & Scrum Master guide"),
                    ("Agile_Coach_Scrum_Master_Interview_QA.md", "Agile Coach & Scrum Master Q&A"),
                    ("Path_AI_Product_Manager.md", "Product Manager guide"),
                    ("AI_Product_Manager_Interview_QA.md", "Product Manager Q&A"),
                    ("Interview_Prep_Google_Cloud_Delivery_Lead.md", "Cloud Delivery Lead Q&A"),
                ]),
            ]),
            ("Technical Deep Dive", [
                ("AI", [
                    ("GenAI_Interview_QA.md", "GenAI Q&A"),
                    ("Agents_Interview_QA.md", "Agentic AI / Agents Q&A"),
                    ("LangChain_LangGraph_Interview_QA.md", "LangChain / LangGraph Q&A"),
                    ("MCP_Interview_QA.md", "MCP Q&A"),
                    ("RAG_LLMOps_Interview_QA.md", "RAG & LLMOps Q&A"),
                    ("ML_Fundamentals_Interview_QA.md", "ML Fundamentals Q&A"),
                    ("ML_System_Design_Interview_QA.md", "ML System Design Q&A"),
                    ("Fine_Tuning_Model_Internals_Interview_QA.md", "Fine-tuning & LLM Internals Q&A"),
                    ("AI_Security_Interview_QA.md", "AI Security Q&A"),
                ]),
                ("Data", [
                    ("SQL_Interview_QA.md", "SQL Q&A"),
                    ("Snowflake_Interview_QA.md", "Snowflake Q&A"),
                    ("Snowflake_Scenarios.md", "Snowflake Scenarios"),
                    ("Snowflake_Cortex_Interview_QA.md", "Snowflake Cortex Q&A"),
                    ("Data_Modeling_Interview_QA.md", "Data Modeling Q&A"),
                    ("Statistics_Experimentation_Interview_QA.md", "Statistics & Experimentation Q&A"),
                    ("Databricks_Interview_QA.md", "Databricks Q&A"),
                    ("dbt_Interview_QA.md", "dbt Q&A"),
                    ("Microsoft_Fabric_Interview_QA.md", "Microsoft Fabric Q&A"),
                ]),
                ("Platform", [
                    ("Python_Interview_QA.md", "Python Q&A"),
                    ("AWS_Interview_QA.md", "AWS Q&A"),
                    ("Azure_GCP_Interview_QA.md", "Azure & GCP Q&A"),
                    ("DevOps_Interview_QA.md", "DevOps Q&A"),
                    ("FastAPI_Interview_QA.md", "FastAPI Q&A"),
                ]),
                ("Leadership", [
                    ("Leadership_Delivery_Interview_QA.md", "Leadership & Delivery Q&A"),
                ]),
            ]),
            ("System Design & Scenarios", [
                ("System_Design_Interview_QA.md", "System Design Q&A"),
                ("Interview_Why_Interactive.md", "Keep Asking Why (interactive drill)"),
                ("Interview_Requirements_to_Production.md", "Requirements \u2192 Production"),
                ("Interview_Production_Incidents.md", "Production Incident Interviews"),
                ("Interview_Why_Chains.md", "The Interviewer Keeps Asking Why"),
            ]),
            ("Coding", [
                ("FDE_Coding_Interview_Prep.md", "FDE Coding Prep"),
                ("FDE_LiveCoding_Scenarios_Prep.md", "Live-Coding & Scenarios"),
                ("DSA_Interview_QA.md", "Data Structures & Algorithms Q&A"),
            ]),
            ("Behavioral & Plans", [
                ("Behavioral_STAR_Interview_QA.md", "Behavioral / STAR Q&A"),
                ("Interview_Cheat_Sheets.md", "Master Cheat Sheets"),
                ("Interview_30_Day_Plan.md", "30-Day Prep Plan"),
            ]),
        ]

        # Map available interview pages by base filename.
        available = {Path(rel).name: rel for rel, _t in interview_entries}
        # Curated role-guide pages: authored under personal-docs/ and always
        # synced to Personal-SourceCode/, but their filenames don't match the
        # interview catalog keywords, so register them explicitly (only if the
        # synced file is actually present).
        for _pb in ("Path_AI_Engineer.md", "Path_FDE.md",
                    "Path_AI_Platform_Engineer.md", "Path_Engineering_Manager.md",
                    "Path_Technical_Program_Manager.md", "Path_Agile_Coach_Scrum_Master.md",
                    "Path_AI_Product_Manager.md", "Path_Data_Platform.md",
                    "Path_Staff_Principal_Architect.md", "Snowflake_Scenarios.md"):
            if (DOCS_DIR / P / _pb).exists():
                available[_pb] = f"{P}{_pb}"
        # Role landing pages (content/For/*) absorbed into Role tracks.
        for _rel in ("For/ai-engineers/index.md", "For/data-engineers/index.md",
                     "For/forward-deployed-engineers/index.md",
                     "For/platform-engineers/index.md", "For/architects/index.md",
                     "For/staff-engineers/index.md"):
            if (DOCS_DIR / _rel).exists():
                available[_rel] = _rel
        index_base = "Interview_Guide_Overview.md"
        # Pages that live in the top-level PRACTICE tab must NOT reappear here
        # (in an explicit group) — that's what
        # caused the duplicate nav entries. Pre-seed them as already-placed.
        # Redirect stubs to the app — never listed in the library nav.
        practice_tab_bases = {
            "Interview_Practice.md",
            "Interview_Master_Simulator.md",
            "Interview_Progress.md",
        }
        placed_bases = {index_base} | practice_tab_bases

        nav.append("  - Interview Prep:")
        # Overview page as the bare section index (icon + landing).
        if index_base in available:
            nav.append(f"      - {available[index_base]}")

        def emit(pages, indent):
            for base, lbl in pages:
                if base in available:
                    nav.append(f"{indent}- {nav_label(lbl)}: {available[base]}")
                    placed_bases.add(Path(base).name)

        for group_label, pages in groups:
            # Nested groups: [(sublabel, [(base, label), ...]), ...]
            if pages and isinstance(pages[0][1], list):
                nav.append(f"      - {group_label}:")
                for sub_label, sub_pages in pages:
                    if any(b in available for b, _l in sub_pages):
                        nav.append(f"          - {sub_label}:")
                        emit(sub_pages, "              ")
            elif any(b in available for b, _l in pages):
                nav.append(f"      - {group_label}:")
                emit(pages, "          ")

        # No "More Q&A" safety net: an ungrouped interview page is left out of
        # nav on purpose so validate_nav_coverage() fails the sync and forces
        # an explicit placement decision instead of a junk drawer.

    # Study Guide tab removed (Phase 1): the Complete Study Guide page lives
    # under Learn above. Course modules are not published (build_module_pages
    # returns []), so no tab is emitted for them.

    # ----- Any leftover categories (e.g. "More") not placed above -------------
    placed = {"Study Guide", "Interview Guide", "Projects & POCs"}  # Study Guide placed under Learn
    # Pages already placed explicitly (registry / role tracks / deep dive)
    # must not reappear via a leftover keyword bucket (e.g. Snowflake
    # Scenarios and the Path guides categorize as "More").
    already_in_nav = set()
    for _line in nav:
        _m = re.search(r":\s+(\S+\.md)\s*$", _line.strip())
        if _m:
            already_in_nav.add(_m.group(1))
        elif _line.strip().startswith("- ") and _line.strip().endswith(".md"):
            already_in_nav.add(_line.strip()[2:].strip())
    for name, _icon, _kw in CATEGORIES:
        if name in placed:
            continue
        entries = [e for e in buckets.get(name, [])
                   if e[0] not in already_in_nav and e[0] not in PAGE_REGISTRY]
        if not entries:
            continue
        nav.append(f"  - {name}:")
        for rel_dest, title in sorted(entries, key=lambda e: e[1].lower()):
            nav.append(f"      - {nav_label(title)}: {rel_dest}")

    # ----- Help Center (authored under content/Help/) ------------------------
    help_dir = CONTENT_DIR / "Help"
    if help_dir.exists():
        nav.append("  - Help:")
        for rel, label in HELP_PAGES:
            if (help_dir / rel).exists():
                nav.append(f"      - {label}: Help/{rel}")

    # ----- Link out to the product -------------------------------------------
    nav.append("  - Open the app \u2197: " + APP_URL)

    # Legal / utility pages (Privacy, Terms, Disclaimer, Contact) are intentionally
    # NOT added to the top nav. They are surfaced in the site FOOTER instead, via
    # the Material theme override at overrides/partials/footer.html (declutters
    # the top nav; matches the standalone pricing page footer). The pages are still
    # built and reachable by URL — MkDocs emits an informational "not in nav" note
    # only (strict mode is off), which is expected here.

    validate_nav_coverage(nav)
    block = "# NAV:BEGIN\n" + "\n".join(nav) + "\n# NAV:END"
    text = MKDOCS_YML.read_text(encoding="utf-8")
    pattern = re.compile(r"# NAV:BEGIN.*?# NAV:END", re.DOTALL)
    text = pattern.sub(block, text) if pattern.search(text) else text.rstrip() + "\n\n" + block + "\n"
    MKDOCS_YML.write_text(text, encoding="utf-8")


# ---------------------------------------------------------------------------
# Phase 2 URL cleanup (Dec 2026): clean public URLs, old URLs redirect.
#
# Source folders keep their historical names (content/GenAI-Topics,
# personal-docs/); only the *built* docs/ paths change, so no source file
# moves and no content is edited. apply_url_cleanup() runs last in the sync:
# it renames the generated pages, rewrites every internal link to the new
# path, rewrites the nav block in mkdocs.yml, and writes docs/redirects.json
# (old .html -> new .html) which finalize_site.py turns into meta-refresh
# redirect stubs at the old URLs. Keep the stubs for at least 6 months:
# app deep links, bookmarks and search results still use the old URLs.
#
#   Personal-SourceCode/<Name>.md  -> interview/<kebab-name>.md
#   Personal-SourceCode/Pricing.md -> pricing.md
#   GenAI-Topics/<slug>/index.md   -> learn/<slug>/index.md
#   Technologies/<slug>/index.md   -> learn/data-cloud/<slug>/index.md
#   Where-To-Start/index.md        -> start/index.md
# ---------------------------------------------------------------------------

def _kebab(name: str) -> str:
    s = name.replace("_", "-")
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", s)
    s = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1-\2", s)
    s = re.sub(r"-+", "-", s.lower()).strip("-")
    return s


def clean_url_path(rel: str) -> str:
    """Map a generated docs/-relative .md path to its clean public path."""
    parts = rel.split("/")
    head, rest = parts[0], parts[1:]
    if head == "Personal-SourceCode" and rest:
        if rest == ["Pricing.md"]:
            return "pricing.md"
        stem = rest[-1][:-3] if rest[-1].endswith(".md") else rest[-1]
        dirs = [_kebab(d) for d in rest[:-1]]
        return "/".join(["interview", *dirs, _kebab(stem) + ".md"])
    if head == "GenAI-Topics":
        return "/".join(["learn", *rest]) if rest else "learn/index.md"
    if head == "Technologies":
        return "/".join(["learn", "data-cloud", *rest]) if rest else "learn/data-cloud/index.md"
    if head == "Where-To-Start":
        return "/".join(["start", *rest]) if rest else "start/index.md"
    return rel


def _html_of(md_rel: str) -> str:
    return md_rel[:-3] + ".html" if md_rel.endswith(".md") else md_rel


_LINK_RE = re.compile(r"(\]\()([^)\s]+)(\))")
_ATTR_RE = re.compile(r"((?:href|src)=[\"'])([^\"']+)([\"'])")


def apply_url_cleanup() -> dict[str, str]:
    """Rename generated pages to clean URLs and rewrite internal links.

    Returns the old->new .html redirect map (also written to
    docs/redirects.json for finalize_site.py). Fails the sync on any
    collision or nav path that no longer exists.
    """
    md_files = [p.relative_to(DOCS_DIR).as_posix()
                for p in sorted(DOCS_DIR.rglob("*.md"))
                if "Course-Modules" not in p.parts]
    renames = {rel: clean_url_path(rel) for rel in md_files
               if clean_url_path(rel) != rel}
    unchanged = set(md_files) - set(renames)
    collisions = [new for new in renames.values() if new in unchanged]
    dupes = [new for new in set(renames.values())
             if list(renames.values()).count(new) > 1]
    if collisions or dupes:
        raise SystemExit(f"URL CLEANUP collision: {collisions + dupes}")

    # Rewrite links in every generated text file before renaming, resolving
    # each relative target against the file's OLD location and re-relativising
    # it from the NEW location (Technologies pages gain one directory level).
    text_exts = {".md", ".js", ".html", ".json", ".txt", ".css"}
    old_html = {_html_of(o): _html_of(n) for o, n in renames.items()}
    old_md = dict(renames)

    def rewrite_target(target: str, old_dir: str, new_dir: str) -> str:
        if target.startswith(("http://", "https://", "mailto:", "#", "data:")):
            return target
        path, sep, anchor = target.partition("#")
        path, qsep, query = path.partition("?")
        suffix = (qsep + query if qsep else "") + (sep + anchor if sep else "")
        if not path:
            return target
        if path.startswith("/"):
            # Site-absolute: /library/<old> or /<old> -> clean equivalent.
            for prefix in ("/library/", "/"):
                if path.startswith(prefix) and path[len(prefix):] in old_html:
                    return prefix + old_html[path[len(prefix):]] + suffix
            return target
        resolved = posixpath.normpath(posixpath.join(old_dir, path))
        if resolved.startswith(".."):
            return target
        if resolved in old_md:
            mapped = old_md[resolved]
        elif resolved in old_html:
            mapped = old_html[resolved]
        elif resolved.endswith(".md") and clean_url_path(resolved) != resolved:
            mapped = clean_url_path(resolved)
        else:
            # Unchanged target: still re-relativise if the linking page moved
            # to a different depth (e.g. Technologies -> learn/data-cloud).
            if old_dir == new_dir:
                return target
            mapped = resolved
        return posixpath.relpath(mapped, new_dir or ".") + suffix

    for path in sorted(DOCS_DIR.rglob("*")):
        if not path.is_file() or path.suffix not in text_exts:
            continue
        if "Course-Modules" in path.parts and "files" in path.parts:
            continue
        rel = path.relative_to(DOCS_DIR).as_posix()
        old_dir = posixpath.dirname(rel)
        new_dir = posixpath.dirname(renames.get(rel, rel))
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        new_text = _LINK_RE.sub(
            lambda m: m.group(1) + rewrite_target(m.group(2), old_dir, new_dir) + m.group(3),
            text)
        new_text = _ATTR_RE.sub(
            lambda m: m.group(1) + rewrite_target(m.group(2), old_dir, new_dir) + m.group(3),
            new_text)
        # Root-relative path strings embedded in JS/config (no ../ prefix to
        # resolve): exact old .html/.md path -> clean path.
        for old, new in sorted({**old_html, **old_md}.items(),
                               key=lambda kv: -len(kv[0])):
            new_text = new_text.replace(old, new)
        if new_text != text:
            path.write_text(new_text, encoding="utf-8")

    # Rename the generated pages.
    for old, new in renames.items():
        dest = DOCS_DIR / new
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(DOCS_DIR / old), str(dest))
    for old_dir_name in ("Personal-SourceCode", "GenAI-Topics",
                         "Technologies", "Where-To-Start"):
        old_dir = DOCS_DIR / old_dir_name
        if old_dir.is_dir() and not any(old_dir.rglob("*")):
            shutil.rmtree(old_dir, ignore_errors=True)

    # Rewrite the nav block write_nav() just generated.
    yml = MKDOCS_YML.read_text(encoding="utf-8")
    for old, new in sorted(renames.items(), key=lambda kv: -len(kv[0])):
        yml = yml.replace(old, new)
    MKDOCS_YML.write_text(yml, encoding="utf-8")
    nav_paths = re.findall(r":\s+(\S+\.md)\s*$", yml, flags=re.MULTILINE)
    missing = [p for p in nav_paths if not (DOCS_DIR / p).exists()]
    if missing:
        raise SystemExit(f"URL CLEANUP: nav paths missing after rename: {missing}")

    redirects = {_html_of(o): _html_of(n) for o, n in sorted(renames.items())}
    (DOCS_DIR / "redirects.json").write_text(
        json.dumps({"redirects": redirects}, indent=1) + "\n", encoding="utf-8")
    print(f"URL cleanup: {len(redirects)} pages moved to clean URLs; "
          f"redirect map written to docs/redirects.json")
    return redirects



# Keep Mermaid's native SVG dimensions so labels are not squeezed to the
# article width. The shared diagram frame handles the responsive viewport.
# Only generated Markdown is changed; authored graph definitions stay intact.
_MERMAID_VIEW = '%%{init: {"flowchart":{"useMaxWidth":false},"sequence":{"useMaxWidth":false},"gantt":{"useMaxWidth":false}}}%%'

def configure_mermaid_viewports() -> int:
    count = 0
    pattern = re.compile(r"^([ \t]*)(`{3,})mermaid[ \t]*\n", re.MULTILINE)
    for page in sorted(DOCS_DIR.rglob("*.md")):
        source = page.read_text(encoding="utf-8")
        def add_view(match):
            nonlocal count
            count += 1
            directive = match.group(1) + _MERMAID_VIEW + "\n"
            # Idempotent if regenerated content has already been configured.
            if source.startswith(directive, match.end()):
                return match.group(0)
            return match.group(0) + directive
        result = pattern.sub(add_view, source)
        if result != source:
            page.write_text(result, encoding="utf-8")
    print(f"Mermaid: configured {count} native-size diagram viewports")
    return count


def add_interview_bank_navigation() -> int:
    """Decorate the generated Q&A pages; preserve authored question+answer bodies.

    The practice bank defines the set for collapsible Q&A. The older FDE worked
    Q&A page has bold Q: paragraphs rather than details; it remains readable.
    Static first-question and index links work even without the enhancement JS.
    """
    from build_practice_questions import TOPICS
    stems = list(TOPICS) + ["Forward_Deployed_Engineer_Interview_QA"]
    count = 0
    for stem in stems:
        page = DOCS_DIR / clean_url_path(f"Personal-SourceCode/{stem}.md")
        source = page.read_text(encoding="utf-8")
        legacy = stem == "Forward_Deployed_Engineer_Interview_QA"
        pattern = r'^\*\*Q: ' if legacy else r'^\?\?\? question "'
        prompts = list(re.finditer(pattern, source, flags=re.MULTILINE))
        if not prompts:
            raise SystemExit(f"Interview bank has no questions: {page}")
        first = prompts[0].start()
        source = source[:first] + '<span id="first-interview-question"></span>\n\n' + source[first:]
        h1 = re.search(r'^# .+$', source, re.MULTILINE)
        if not h1:
            raise SystemExit(f"Interview bank has no title: {page}")
        instructions = ("Read a worked example, then rehearse using your own experience. "
                        "These are examples, not personal claims to repeat."
                        if legacy else
                        "Try each question aloud before revealing its model answer. "
                        "Compare your reasoning, trade-offs and evidence.")
        panel = (
            f'\n\n<div class="or-bank-guide" data-bank-kind="{"worked" if legacy else "recall"}" '
            f'data-question-count="{len(prompts)}" markdown>\n\n'
            f'<p class="or-portal-eyebrow">INTERVIEW BANK · {len(prompts)} {"WORKED QUESTIONS" if legacy else "QUESTIONS"}</p>\n\n'
            f'{instructions}\n\n'
            '<div class="or-bank-actions" markdown>\n\n'
            '[Start questions](#first-interview-question){ .md-button .md-button--primary }\n'
            '[Master cheat sheets](interview-cheat-sheets.md){ .md-button }\n'
            '[All question banks](interview-guide-overview.md#all-question-banks){ .md-button }\n\n'
            '</div>\n\n</div>'
        )
        source = source[:h1.end()] + panel + source[h1.end():]
        page.write_text(source, encoding="utf-8")
        count += 1
    print(f"Interview revision: {count} question-bank navigation panels")
    return count


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    clean_generated()
    copy_authored_content()
    md_catalog = sync_markdown()
    modules = build_module_pages()
    build_code_project_pages()
    inject_related_modules(modules)
    write_index(md_catalog, modules)
    write_nav(md_catalog, modules)
    apply_url_cleanup()
    configure_mermaid_viewports()
    add_interview_bank_navigation()
    print(
        f"Authored content + {len(md_catalog)} markdown files + "
        f"{len(modules)} course modules synced into {DOCS_DIR}"
    )
