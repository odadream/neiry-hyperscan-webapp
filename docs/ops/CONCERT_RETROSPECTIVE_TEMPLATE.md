# Retrospective Template — Concert Roadmap

> Используется после завершения каждой фазы Roadmap.  
> Результат сохраняется в `var/audit/retro-phase-N-<iso>.md`.

---

## Мета

| Поле | Значение |
|------|----------|
| Phase | Phase N — [название] |
| Дата начала | YYYY-MM-DD |
| Дата окончания | YYYY-MM-DD |
| Длительность (план/факт) | X дней / Y дней |
| Участники | @dev1, @dev2, @operator |
| Gate пройден | Да / Нет (дата) |

---

## 1. What Went Well (🟢)

| # | Что было хорошо | Категория |
|---|-----------------|-----------|
| 1 | | code / process / communication / tools |
| 2 | | |
| 3 | | |

---

## 2. What Went Wrong (🔴)

| # | Что пошло не так | Влияние | Категория |
|---|------------------|---------|-----------|
| 1 | | blocker / major / minor | code / process / communication / tools |
| 2 | | | |

---

## 3. Blockers & Surprises

| # | Блокер / Сюрприз | Когда возник | Как разрешили | Время потеряно |
|---|------------------|--------------|---------------|----------------|
| 1 | | | | X часов |

---

## 4. Metrics

### Time

| Метрика | План | Факт | Δ |
|---------|------|------|---|
| Общая длительность фазы | | | |
| Время на разработку | | | |
| Время на тестирование | | | |
| Время на фиксы багов | | | |
| Время на review | | | |

### Quality

| Метрика | Значение |
|---------|----------|
| Коммитов | |
| PR создано | |
| PR отклонено / переделано | |
| Багов найдено внутри фазы | |
| Багов найдено после merge | |
| Audit blocker | 0 |
| Audit major | |
| Audit minor | |

### Performance (если применимо)

| Метрика | До фазы | После фазы | Δ |
|---------|---------|------------|---|
| Gateway FPS | | | |
| DSP bundle rate | | | |
| Build time | | | |
| Bundle size (Dashboard) | | | |

---

## 5. Code & Architecture

### Изменённые компоненты

```
apps/gateway/src/...
apps/dashboard/src/...
apps/dsp-engine/src/...
```

### Technical Debt Created

| # | Долг | Приоритет | Когда погасить |
|---|------|-----------|----------------|
| 1 | | P1/P2/P3 | Phase X |

### Architectural Decisions

| # | Решение | Альтернатива | Почему выбрали это |
|---|---------|--------------|-------------------|
| 1 | | | |

---

## 6. Test & Validation

| Тест | Статус | Комментарий |
|------|--------|-------------|
| L0 Static | ✅/❌ | |
| L1 Unit | ✅/❌ | |
| L2 Integration | ✅/❌ | |
| L3 Smoke | ✅/❌ | |
| L4 Live Gate | ✅/❌ | |
| L5 Soak | ✅/❌/N/A | |

### Найденные баги

| # | Баг | Severity | Исправлен | Regression test добавлен |
|---|-----|----------|-----------|-------------------------|
| 1 | | blocker/major/minor | Да/Нет | Да/Нет |

---

## 7. Action Items (для следующей фазы)

| # | Действие | Ответственный | Дедлайн | Phase |
|---|----------|---------------|---------|-------|
| 1 | | | | |
| 2 | | | | |

---

## 8. Risk Update

Обновить `ROADMAP_TO_CONCERT_2026.md` Risk Register:

| Risk ID | Статус | Комментарий |
|---------|--------|-------------|
| R1 | открыт/закрыт/изменён | |
| Y1 | открыт/закрыт/изменён | |

---

## 9. Go / No-Go Decision

| Критерий | Статус |
|----------|--------|
| Gate script пройден | ✅ / ❌ |
| Audit clean (0 blocker, 0 major) | ✅ / ❌ |
| Regression previous phases | ✅ / ❌ |
| Документация обновлена | ✅ / ❌ |
| Ретро заполнено | ✅ / ❌ |

**Решение:** ⏩ Go (начать Phase N+1) / 🛑 No-Go (дороботать Phase N)

**Подпись:** _________________ (date)

---

## Appendix: Quick Retro Prompt for Agent

```
Проведи ретроспективу Phase N. Используй шаблон:
docs/ops/CONCERT_RETROSPECTIVE_TEMPLATE.md

Данные для анализа:
- git log --oneline concert/v1..feat/phase-N-...
- var/audit/run-<latest>/summary.md
- var/logs/ (если есть soak logs)
- Список PR и комментариев

Заполни разделы 1–9. Особое внимание на:
- Time metrics (план vs факт)
- Баги и их severity
- Technical debt
- Action items для Phase N+1

Результат сохрани в var/audit/retro-phase-N-<today>.md
```
