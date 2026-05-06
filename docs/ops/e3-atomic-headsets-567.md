# Атомарная проверка: E3 и гарнитуры 5, 6, 7

Цель: один ESP (лейбл **E3**, COM как в [`var/temp/esp32-modules.json`](../../var/temp/esp32-modules.json)) и по очереди allowlist для **одной**, **двух**, **трёх** гарнитур с инвентарными номерами **5 / 6 / 7**:

| № | Серийный (реестр) | MAC |
|---|-------------------|-----|
| 5 | 822222 | `c1:b9:9b:4e:88:70` |
| 6 | 822273 | `d3:78:f1:2d:93:bd` |
| 7 | 822096 | `d3:a1:df:fd:ec:98` |

Партиции заданы в [`docs/devices/esp32-e3-567-atomic/`](../devices/esp32-e3-567-atomic/).

## Предпосылки

1. **`apps/esp32-bridge`** собран (`npm run build`).
2. Прошивка E3 с **`diag.led.sys`** в `recompute_led_state()` (переходы LED v2.0 на UART один-в-один с документом [`esp32-led-indication.md`](esp32-led-indication.md)).
3. В профиле флота есть ровно одна строка **`E3`** с корректным `serial`/`relayPort`/`controlPort`.
4. Остальные ESP и сервисы не держат COM E3 и не мешают BLE (или остановите лишнее).

## Запуск скриптом

Из корня репозитория:

```powershell
pwsh -NoProfile -File .\scripts\lab-e3-headsets-567-phases.ps1 -Phase All -OrchDurationSec 420
```

Один шаг (`-Phase 1` \| `2` \| `3`) — только соответствующая партиция.

С паузами между шагами (смотреть LED вручную):

```powershell
pwsh -NoProfile -File .\scripts\lab-e3-headsets-567-phases.ps1 -Phase All -PauseBetweenPhases
```

## Что считать «успешной» корреляцией

1. **Визуально (LED)** — по таблице base states в [`esp32-led-indication.md`](esp32-led-indication.md):
   - фаза 1: после стабилизации — `STREAMING_1` (или `CONNECTED_1` до команды стрима на хосте);
   - фаза 2 — `STREAMING_2`, пульс быстрее;
   - фаза 3 — `STREAMING_3` — **радуга** на все три потока.
2. **По UART/мосту** (`esp32-bridge` лог, уровень `info`):
   - строки `esp-led-sys` с полем `sysState`: `streaming-1` → `streaming-2` → `streaming-3` после подключения и старта стримов для всех allowlist‑MAC на этой фазе;
   - вспомогательно — `diag.state`, `device.connected`, `stream.packet`.

Ограничение: строка **`diag.state`** с состоянием `streaming` **не различает** `streaming-1`/`streaming-2`/радугу; для строгой проверки используйте **`diag.led.sys`**.
