# Monorepo layout

Single repository for stage-grade hyperscanning plus companion domains (perception, generated media, stage effects) under **one network and platform architecture**.

Canonical detail per domain: [docs/domains/](../domains/).

## Directory map

| Area | Path | Role |
|------|------|------|
| Shared contracts | `libs/contracts/` | Cross-domain messages and API shapes (schemas TBD) |
| Domain code | `libs/domains/<name>/` | Adapters and domain logic; no imports from sibling domains |
| Neiry SDK glue | `libs/domains/neiry/sdk-adapters/` | Vendor SDK wrappers |
| Ingress | `services/gateway/` | Device session ingress, reconnection, delivery |
| Coordination | `services/orchestration/` | Session policy and routing between domains (placeholder) |
| UIs | `apps/` | Operator and stage apps |
| Docs by domain | `docs/domains/` | Scope and boundaries per domain |
| AI / RAG | `docs/ai/` | Runbooks and retrieval config |
| Venues | `docs/venues/` | Site-specific operational notes |

## Dependency rule

```mermaid
flowchart TB
  subgraph allowed [Allowed dependencies]
    domains[libs_domains_*]
    contracts[libs_contracts]
    platform[libs_platform future]
    services[services_*]
    domains --> contracts
    domains --> platform
    services --> contracts
    services --> domains
  end
  subgraph forbidden [Forbidden]
    d1[domain_A] --> d2[domain_B]
  end
```

- **Do not** import one `libs/domains/*` subtree from another sibling domain.
- **Do** integrate through `libs/contracts`, small shared `libs/platform` helpers (when introduced), and services (`gateway`, `orchestration`).

## Dataflow reference

High-level pipeline today: [system-dataflow.md](system-dataflow.md). Extend that diagram when perception, media, and effects services publish concrete events and consumers.
