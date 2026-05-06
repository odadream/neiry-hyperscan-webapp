# Ночной тест разряда гарнитур (логи + график)

Цель: понять, сколько держит аккумулятор в **реальном EEG-стриме** и какие **ошибки** всплывают за длительность сессии до отключения гарнитуры.

## Что именно логируется

| Источник | Файл | Содержание |
|----------|------|------------|
| Fleet HTTP | `fleet-health.jsonl` | Сводка `connected` / пакеты по всем ESP (`/health`), удобно для «когда последняя голова отвалилась». |
| Gateway WebSocket | `gateway.ndjson` | `device.state`, `device.battery` (если есть источник SOC), `device.stats` (прорежено), `esp32.event` (disconnect / error / diag). |
| Штатные логи bridge | `var/logs/esp32-bridge/<E*>/run_*/` | JSONL от моста (детальный разбор BLE/пакетов при расследованиях). |

### Важно про «батарею»

На пути **ESP32 → BLE notify → stream** в текущей прошивке **нет** поля SOC на каждом пакете EEG (см. формат в `docs/protocols/PROTOCOL_v2.md`). В `device.stats` сохраняется **прокси нагрузки** (нарастающий счётчик пакетов с шлюза): по наклону видно падение потока; по `device.state` и `connected` видно аварии.

Уровень **%** попадёт в логгер только если шлюз его получает, например:

- OSC **`/neiry/status/<shortId>/battery`** (вид Windows CLI/SDK), или  
- **`/neiry/compact/v1`** с полем `bat` от DSP (см. `Unifier`), или  
- отдельные будущие расширения прошивки/моста.

## Запуск (рекомендуется)

Стек уже поднят (**Gateway + Fleet + headsets streaming**):

```powershell
cd D:\…\neiry-hyperscan-webapp
pwsh -NoProfile -File .\scripts\hyperscan-battery-soak.ps1 -Hours 10
```

С авто-стартом тех же служб перед замером:

```powershell
$env:NEIRY_SOAK_SERVICE_ARGS = '-ApplyHeadsetPartition'
pwsh -NoProfile -File .\scripts\hyperscan-battery-soak.ps1 -Hours 10 -StartServices
```

Параметры:

| Параметр | По умолчанию | Комментарий |
|----------|---------------|-------------|
| `-Hours` | (обязателен) | Длительность; поллер делает `Ceil(Hours×3600 / PollSec)` итераций. |
| `-PollSec` | `60` | Период `fleet-health`. |
| `-StatsIntervalMs` | `60000` | Насколько часто сохранять `device.stats` (не забивать диск при 250 Hz апдейтах). |
| `-GatewayWs` | `ws://127.0.0.1:8081` | Другой порт Gateway — переопределить. |
| `-FleetUrl` | `http://127.0.0.1:18888/health` | Если оркестратор ушёл на 18889 — см. консоль старта. |

Артефакты: `var/logs/battery-soak/soak_<timestamp>/` (+ `run-manifest.json`).

## Построение графика (после ночи)

```powershell
python scripts/battery-soak/plot-soak.py ^
  --gateway var/logs/battery-soak/soak_<ts>/gateway.ndjson ^
  --fleet var/logs/battery-soak/soak_<ts>/fleet-health.jsonl ^
  --out-dir var/logs/battery-soak/soak_<ts>/
```

- `soak_summary.csv` — агрегат по минутам (число `connected`, сумма счётчиков с флота, заметки по приросту пакетов).  
- `soak_discharge.png` — если установлен **`matplotlib`** (`pip install matplotlib`).

## Практический чек-лист

1. Полностью зарядить только те головы, для которых измеряем «до нуля», или записать одинаковый старт‑SOC в `note.ps1` / текстовый README рядом.  
2. Не делать параллельно `idf.py flash` по COM занятых мостом.  
3. Убедиться, что профиль партиции `targetMacs` актуален — иначе головы дерутся между ESP и логируется не то.  
4. Если Kinect или другие сервисы держали старый TCP **5556**, используйте свежий `resolve-esp32-modules` (**базовый relay 5570+**).

## Интерпретация

- **`connected`** в `fleet-health` падает скачком — типичное «гарнитура легла».  
- Скачки **`esp32.error` / diag** в `gateway.ndjson` — отложенный постмортем (короткое замыкание ошибок времени падения напряженности питания).  
- Если нужен именно SOC‑график — добавьте путь OSC/SDK или модернизируйте прошивку/контракт notify (за пределами текущего снимка пайплайна ESP).
