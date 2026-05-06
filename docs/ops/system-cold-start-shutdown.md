# Холодный старт и выключение — перенаправление

> **Единый каноничный план:** запуск по слоям, холодный старт, выключение, реестры и шпаргалка перенесены в **`[lab-pipeline-runbook.md`](lab-pipeline-runbook.md)`** (консолидация 2026-05-06), чтобы не расходились версии процедур.
>
> Редактируйте **только** [`lab-pipeline-runbook.md`](lab-pipeline-runbook.md).

## Куда смотреть

| Раньше в этом файле | В runbook |
|---------------------|-----------|
| Сценарии Production / Debug, `-NoCycle` | [§ 4.1](lab-pipeline-runbook.md#41-production-vs-debug-логи-цикла) |
| Двухфазный debug, preflight, `lab-cold-start-automation` | [§ 4.2–4.3](lab-pipeline-runbook.md#42-пошаговый-запуск-когда-целиком-не-взлетает) |
| Шаги A, таблица D0–D12 | [§ 5](lab-pipeline-runbook.md#5-холодный-старт-пошагово) |
| Дашборд A7 / A8, ESP Fleet | [§ 5.3](lab-pipeline-runbook.md#53-дашборд-после-старта) |
| Выключение B / B', DW | [§ 6](lab-pipeline-runbook.md#6-плавное-выключение) |
| Реестры ESP / гарнитур § C | [§ 7](lab-pipeline-runbook.md#7-реестры-и-визарды-не-каждый-день) |
| Быстрая шпаргалка | [§ 10](lab-pipeline-runbook.md#10-одна-шпаргалка) |

Семантика **ESP-primary** (fleet, `source`, приоритет): [`refactor-esp32-primary-pipeline.md`](refactor-esp32-primary-pipeline.md). Сквозной лог цикла: [`cycle-logging.md`](cycle-logging.md).
