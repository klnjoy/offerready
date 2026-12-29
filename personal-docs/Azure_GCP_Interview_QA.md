---
icon: material/cloud-outline
---

# Azure & GCP Interview Q&A — Data and AI Platforms

*Last reviewed: December 2026*

The cloud questions that come up when the job is not on AWS: identity,
networking, warehouse and lakehouse choices, and where AI workloads run on
Azure and Google Cloud. Answer with the service, the trade-off, and what you
would measure — the same discipline as any cloud answer.

!!! tip "How to use this page"
    Open each question only after answering out loud. Related:
    [AWS Interview Q&A](AWS_Interview_QA.md) ·
    [Microsoft Fabric Interview Q&A](Microsoft_Fabric_Interview_QA.md) ·
    [Data Engineering Interview Q&A](DataEngineering_Interview_QA.md).

---

## Identity and networking

??? question "On Azure, how do you give a workload access to storage and a database without storing secrets?"
    Use a managed identity. Azure issues the workload (a Function, App
    Service, AKS pod via workload identity federation, or a Data Factory
    pipeline) an Entra ID identity, and you grant that identity least-privilege
    RBAC roles on the target resources — for example Storage Blob Data
    Contributor on one container, not the whole account. The platform rotates
    the credential for you, so there is no secret in code, config, or a vault
    to leak or expire. Keep Key Vault for the secrets you truly cannot avoid,
    and audit role assignments, because over-broad RBAC is the Azure version
    of an over-privileged IAM policy.

??? question "On GCP, what is the difference between a service account, IAM roles, and VPC Service Controls?"
    A service account is the identity a workload runs as; IAM roles are the
    permission bundles you bind to that identity on a project or resource, and
    they decide what it may do. VPC Service Controls are a different layer:
    they draw a perimeter around managed services such as BigQuery and Cloud
    Storage so data cannot be copied to a project outside the perimeter, even
    by a caller who holds valid credentials. Strong GCP answers name all
    three: short-lived service-account credentials (never downloaded keys),
    predefined roles scoped as narrowly as possible, and a service perimeter
    when exfiltration is the threat you are designing against.

??? question "A private Azure workload must reach a PaaS database with no public exposure. What do you build?"
    Put the workload in a virtual network, give the database a private
    endpoint so it gets a private IP inside that VNet, and disable its public
    network access. Private DNS zones make the service hostname resolve to the
    private address, and network security groups plus Azure Firewall control
    what else the subnet can reach. The interview trap is stopping at
    firewall rules with allow-listed IPs: that still leaves a public endpoint.
    Private endpoint plus public access disabled is the answer that removes
    the internet path entirely, and you prove it by resolving the hostname
    from inside and outside the VNet.

## Data platforms

??? question "BigQuery or a lakehouse on GCS — how do you choose for a new analytics platform on GCP?"
    BigQuery is the default when analysts and SQL are the centre of gravity:
    serverless compute, storage and compute priced separately, partitioning
    and clustering for pruning, and no cluster to tune. A lakehouse on Cloud
    Storage with an open table format earns its place when Spark, ML training,
    or multi-engine access to the same files matters more than SQL
    convenience, or when data must stay in open files for portability. The
    honest trade-off is operational: BigQuery trades file-level control for
    near-zero platform work, while the lakehouse trades your team's time for
    openness. Many teams land raw data in GCS and serve curated tables from
    BigQuery, including external or BigLake tables over the same files.

??? question "On Azure, when do you pick Microsoft Fabric, Databricks, or Synapse-style dedicated SQL pools?"
    Fabric fits Microsoft-centric estates that want one SaaS surface — OneLake
    storage, Power BI, pipelines, and SQL endpoints — with capacity-based
    pricing and little platform engineering. Azure Databricks fits teams whose
    centre of gravity is Spark, ML, and code-first engineering, with Unity
    Catalog for governance across workspaces. Dedicated SQL pools are the
    legacy warehouse pattern: predictable for large, steady T-SQL workloads,
    but you size and pause compute yourself. Choose by the team's skills and
    the BI tool already in place, then check the exit cost: open Delta/Parquet
    storage keeps options open whichever compute you start with.

??? question "How do you control BigQuery cost when a single analyst query can scan terabytes?"
    Attack scan volume first: partition tables by date, cluster on common
    filter columns, and require partition filters so a missing WHERE clause
    fails instead of scanning everything. Then set guardrails — project and
    user quotas, maximum bytes billed per query, and reservations or editions
    capacity for predictable workloads instead of pure on-demand. Attribute
    spend with labels and the INFORMATION_SCHEMA job views so teams see their
    own top queries, and use materialized views or scheduled summary tables
    for dashboards that rescan the same data. The metric to report is cost
    per dashboard or per query class, before and after.

## AI workloads

??? question "Where do you run a production RAG assistant on Azure, and how do you keep data in-boundary?"
    A typical shape: Azure OpenAI for embeddings and chat models using a
    deployment type and geography consistent with the residency requirements,
    Azure AI Search (or a vector store you operate)
    for retrieval with security trimming, Blob Storage or OneLake for source
    documents, and the app on Container Apps or AKS behind your identity
    provider. In-boundary means private endpoints for the model and search
    services, managed identities instead of API keys, customer-managed keys
    where required, content filtering, and redacted audit metadata instead of
    raw prompt/completion logging by default. Private networking does not
    guarantee inference locality: regional Standard/Provisioned types process
    in the selected geography (possibly across its regions), while DataZone
    and Global have different processing perimeters. Verify the deployment
    type, storage and processing contract and document-level authorization at
    retrieval time, not in the prompt.

??? question "On GCP, Vertex AI managed services or self-hosted models on GKE — how do you decide?"
    Start managed: Vertex AI gives hosted foundation models, embeddings,
    vector search, and evaluation tooling with IAM and VPC controls, so a
    small team ships without operating GPUs. Self-host on GKE when you need a
    specific open model, fine-tuned weights, strict data residency the managed
    endpoint cannot meet, or unit economics that only work at sustained high
    utilisation — and then you own autoscaling, GPU capacity, and upgrades.
    Compare total cost per successful request at your real traffic shape, not
    peak benchmarks, and keep the interface behind your own gateway so the
    choice stays reversible.

---

!!! note "Cross-links"
    Related: [AWS Interview Q&A](AWS_Interview_QA.md) ·
    [Microsoft Fabric Interview Q&A](Microsoft_Fabric_Interview_QA.md) ·
    [Snowflake Interview Q&A](Snowflake_Interview_QA.md) ·
    [Interview Guide](Interview_Guide_Overview.md)

**Technical references:** [Azure Foundry deployment and data privacy](https://learn.microsoft.com/azure/ai-foundry/responsible-ai/openai/data-privacy) · [OWASP RAG logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/RAG_Security_Cheat_Sheet.html)
