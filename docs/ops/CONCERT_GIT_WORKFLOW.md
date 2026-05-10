# Git Workflow — Concert Development Track

> Применяется ко всем изменениям в рамках Roadmap `ROADMAP_TO_CONCERT_2026.md`.  
> Базовые правила проекта (tagging, audit loop) дополняются, не заменяются.

---

## 1. Branching Strategy

### Структура веток

```
master (protected)
  └── concert/v1          # integration branch для всего Roadmap
        ├── feat/phase-0-foundation
        ├── feat/phase-1-tracker-rssi
        ├── feat/phase-2-compact-dashboard
        ├── feat/phase-3-signal-lab
        ├── feat/phase-4-hardware-validation
        └── feat/phase-5-production
```

### Правила

| Правило | Описание |
|---------|----------|
| **integration branch** | `concert/v1` — единая ветка для Roadmap. Все фазовые PR мержатся сюда. |
| **feature branches** | Ответвляются от `concert/v1`, называются `feat/phase-N-краткое-описание`. |
| **fix branches** | `fix/phase-N-краткое-описание` — для багфиксов внутри фазы. |
| **docs branches** | `docs/phase-N-краткое-описание` — только документация, не требует live audit. |
| **hotfix** | `hotfix/краткое-описание` — критический фикс, может идти напрямую в `concert/v1` или `master`. |
| **NO long-lived branches** | Максимальный lifetime feature branch — 5 дней. Дробить на smaller PRs. |

### Branch naming convention

```
feat/phase-0-cli-orchestrator
feat/phase-1-frame-v1-rssi-extension
fix/phase-2-dashboard-memory-leak
docs/phase-3-signal-lab-architecture
```

---

## 2. Commit Convention

Продолжаем использовать **Conventional Commits** (уже принят в проекте).

### Scope mapping по фазам

| Фаза | Scope | Пример |
|------|-------|--------|
| 0 | `orchestrator`, `git`, `audit` | `feat(orchestrator): neiry.ps1 status command` |
| 1 | `gateway`, `tracker` | `feat(gateway): add rssi and quality to td.frame.v1` |
| 2 | `dashboard` | `feat(dashboard): compact 12-slot grid layout` |
| 3 | `signal-lab` | `feat(signal-lab): 3D scene renderer with RSSI heatmap` |
| 4 | `validation`, `firmware` | `test(validation): 12-device mock soak gate` |
| 5 | `ops`, `docs` | `docs(ops): concert operator runbook` |

### Commit message template

```
<type>(<scope>): <краткое описание>

<опциональное тело: что и почему>

Refs: ROADMAP_TO_CONCERT_2026.md Phase N
```

Пример:
```
feat(gateway): add rssi, quality, packetLoss to td.frame.v1.statusDelta

Extends DeviceStatus in FrameAssembler so TheaterTracker can
visualize signal quality per marker.

Refs: ROADMAP_TO_CONCERT_2026.md Phase 1
```

---

## 3. Pull Request Policy

### PR Template (обязательно)

```markdown
## Phase
Phase X — [название]

## Что изменено
- [ ] Краткое описание

## Тестирование
- [ ] `audit.ps1 -StaticOnly` проходит (0 blocker, 0 major)
- [ ] `audit.ps1` (live) проходит (services up, smoke OK)
- [ ] Phase gate script проходит (если применимо)
- [ ] Ручное тестирование: [описание]

## Риски
- [ ] Нет breaking changes для предыдущих фаз
- [ ] Документация обновлена (если API менялся)

## Checklist
- [ ] Код следует AGENTS.md и GOLDEN_RULES.md
- [ ] TypeScript strict mode проходит
- [ ] Python syntax проверен
```

### Merge Rules

| Условие | Требование |
|---------|------------|
| **1 approving review** | Обязательно. Reviewer не автор. |
| **Audit clean** | `audit.ps1 -StaticOnly` — 0 blocker, 0 major. |
| **Live smoke** | `audit.ps1` (live) — services up, no regressions. |
| **Phase gate** | Если PR закрывает фазу — соответствующий gate script проходит. |
| **Squash merge** | Все feature/fix PRs squash-мержатся в `concert/v1`. |
| **No merge commits** | История `concert/v1` — линейная (rebase if needed). |

### Merge flow

```bash
# 1. Обновить concert/v1
 git checkout concert/v1 && git pull origin concert/v1

# 2. Rebase feature branch
 git checkout feat/phase-X-...
 git rebase concert/v1

# 3. Push force (если нужно)
 git push --force-with-lease

# 4. Create PR → review → squash merge
```

---

## 4. Tagging for Phases

Используем namespaced tags из существующей политики.

| Событие | Tag | Команда |
|---------|-----|---------|
| Phase 0 complete | `concert/phase-0/v1.0.0` | `git tag concert/phase-0/v1.0.0 concert/v1` |
| Phase 1 complete | `concert/phase-1/v1.0.0` | `git tag concert/phase-1/v1.0.0 concert/v1` |
| Phase N fix | `concert/phase-N/v1.0.1` | patch increment |
| Concert ready (all phases) | `track/monorepo/v4.0.0` | глобальный релиз |

**Tag message обязателен:**
```bash
git tag -a concert/phase-1/v1.0.0 -m "Phase 1: Gateway→Tracker RSSI/quality extension. Tracker shows signal quality per marker."
```

---

## 5. Pre-Commit Hooks (рекомендация)

Добавить в `.githooks/pre-commit` или husky:

```bash
#!/bin/sh
# Quick checks before every commit
set -e

echo "[pre-commit] TypeScript check..."
cd apps/gateway && npx tsc --noEmit && cd ../..

echo "[pre-commit] Python syntax..."
find apps/dsp-engine -name "*.py" -exec python -m py_compile {} +

echo "[pre-commit] Lint check..."
cd apps/dashboard && npm run lint && cd ../..
```

Установка:
```bash
git config core.hooksPath .githooks
chmod +x .githooks/pre-commit
```

---

## 6. WIP Policy

| Состояние | Действие |
|-----------|----------|
| Dirty files > 10 | Немедленный коммит или stash. Не работать с >10 изменёнными файлами. |
| Untracked files | Либо `.gitignore`, либо `git add`, либо удалить. |
| Work in progress commit | Допустим `git commit -m "WIP: phase-2 dashboard layout draft"`, но перед PR — squash/fixup. |
| Stash | Использовать `git stash push -m "phase-2: midway on sync graph"` вместо бесконечных WIP коммитов. |

---

## 7. Rollback Policy

| Сценарий | Действие |
|----------|----------|
| Phase N ломает предыдущие фазы | `git revert <merge-commit>` в `concert/v1`, fix в новом branch, re-merge. |
| Нужно откатить на стабильное состояние | `git checkout concert/phase-(N-1)/v1.0.0` — последний стабильный тег. |
| Hotfix на концерте | Branch от последнего тега, PR в `concert/v1`, fast-forward merge, новый tag. |

---

## 8. Git Hygiene Checklist (перед каждым PR)

```bash
# 1. Проверить что коммитятся только нужные файлы
git status

# 2. Проверить diff на отладочный код
git diff --cached | grep -n "console.log\|debugger\|TODO\|FIXME\|HACK"

# 3. Проверить что нет секретов
git diff --cached | grep -ni "password\|secret\|token\|api_key"

# 4. Убедиться что коммит messages следуют convention
git log --oneline -5

# 5. Audit clean
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
```

---

*Этот workflow действует с момента создания ветки `concert/v1` до merge `track/monorepo/v4.0.0`.*
