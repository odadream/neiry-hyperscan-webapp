# Аудит Архитектуры Neiry Hyperscan Pipeline

> **Исторический снимок аудита** 2026-04-24 (`restructure/monorepo` @ `523f3f6`). Не использовать как руководство по **текущей** системе. Актуально: [`planned-architecture-master.md`](planned-architecture-master.md), [`../ops/lab-pipeline-runbook.md`](../ops/lab-pipeline-runbook.md).

**Дата аудита:** 2026-04-24 (Обновлено 2026-04-25)
**Версия:** restructure/monorepo @ 523f3f6
**Статус:** зафиксированный снимок (архив текста ниже без правок содержания)

---

## Содержание

1. [Общая Архитектура](#1-общая-архитектура)
2. [Критические Проблемы (9 шт.)](#2-критические-проблемы)
3. [Таблица Исправлений](#3-таблица-исправлений)
4. [Рекомендации](#4-рекомендации)
5. [Чеклист Запуска](#5-чеклист-запуска)

---

## 1. Общая Архитектура

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         ПОЛНЫЙ PIPELINE EEG → ВИЗУАЛИЗАТОР                 │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────┐    ┌─────────────┐ │
│  │  Neiry      │    │  Neiry      │    │  Neiry      │    │  Neiry      │ │
│  │  Headband   │    │  Headband   │    │  Headband   │    │  Headband   │ │
│  │  (BLE)      │    │  (BLE)      │    │  (BLE)      │    │  (BLE)      │ │
│  └──────┬──────┘    └──────┬──────┘    └──────┬──────┘    └──────┬──────┘ │
│         │                  │                  │                  │        │
│         ▼                  ▼                  ▼                  ▼        │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │              apps/cli/src/core/index.ts (Node.js)                    │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────────┐  │  │
│  │  │DeviceManager │  │EEGCollector  │  │ConnectionOrchestrator    │  │  │
│  │  │  (BLE GATT)  │──│  (CSV+LSL)   │──│   (Auto-connect logic)   │  │  │
│  │  └──────────────┘  └──────┬───────┘  └──────────────────────────┘  │  │
│  │                           │                                         │  │
│  │                    ┌──────┴───────┐                                │  │
│  │                    │ LSLExporter   │                                │  │
│  │                    │ (TypeScript)  │                                │  │
│  │                    └──────┬───────┘                                │  │
│  │                           │ stdin/stdout JSON                      │  │
│  │                    ┌──────┴───────┐                                │  │
│  │                    │ lsl-bridge.py │                                │  │
│  │                    │  (Python)     │                                │  │
│  │                    └──────┬───────┘                                │  │
│  │                           │ pylsl.StreamOutlet                     │  │
│  └───────────────────────────┼────────────────────────────────────────┘  │
│                              │                                            │
│                              ▼ LSL UDP multicast                         │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │                         LSL NETWORK LAYER                          │  │
│  │              (UDP multicast, stream discovery)                       │  │
│  └───────────────────────────┬─────────────────────────────────────────┘  │
│                              │                                            │
│              ┌───────────────┼───────────────┐                           │
│              ▼               ▼               ▼                           │
│  ┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐            │
│  │lsl-bandpower-osc│ │lsl-intersync-osc│ │ lsl-simulator   │            │
│  │    (Python)     │ │    (Python)     │ │    (Python)     │            │
│  │  Port: 7002*    │ │  Port: 7002*    │ │  (creates LSL)  │            │
│  │  *unified       │ │  *unified       │ │                 │            │
│  └────────┬────────┘ └────────┬────────┘ └─────────────────┘            │
│           │                   │                                          │
│           │   OSC UDP         │   OSC UDP                                │
│           ▼                   ▼                                          │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │                    osc-bridge.py (Python)                            │  │
│  │              Listens: UDP 7002  →  Forwards: WS 8080                 │  │
│  └───────────────────────────┬─────────────────────────────────────────┘  │
│                              │ WebSocket                                  │
│                              ▼                                            │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │                    Browser (Chrome/Firefox)                          │  │
│  │              apps/visualizer/index.html + src/main.js                │  │
│  │                    Three.js WebGL2 Visualizer                        │  │
│  └─────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Компоненты

| Компонент | Файл | Язык | Роль | Status |
|-----------|------|------|------|--------|
| CLI App | `apps/cli/src/core/index.ts` | TypeScript/Node.js | BLE → CSV + LSL | ✅ Active |
| LSL Bridge | `apps/cli/src/core/lsl-bridge-with-dsp.py` | Python | JSON stdin → LSL Outlet | ✅ Active |
| LSL Exporter | `apps/cli/src/core/lsl-exporter.ts` | TypeScript | Управляет Python bridge | ✅ Active |
| Band Power | `apps/cli/src/legacy/lsl-bandpower-osc.py` | Python | LSL → FFT → OSC | ⚠️ Legacy |
| Inter-Sync | `apps/cli/src/legacy/lsl-intersync-osc.py` | Python | LSL → PLV/wPLI → OSC | ⚠️ Legacy |
| OSC Bridge | `apps/visualizer/src/osc-bridge.py` | Python | OSC UDP → WebSocket JSON | ✅ Active |
| Visualizer | `apps/visualizer/src/main.js` | JavaScript | WebSocket → Three.js | ✅ Active |
| LSL Simulator | `apps/visualizer/src/lsl-simulator.py` | Python | Fake EEG → LSL | ✅ Active |
| Demo Generator | `apps/visualizer/src/demo-generator.py` | Python | Fake data → WebSocket | ⚠️ Deprecated |

---

## 2. Критические Проблемы

### 🔴 ПРОБЛЕМА 1: Путаница с портами OSC

**Описание:** Каждый модуль использовал свой порт по умолчанию. Bridge слушал на 7002, но bandpower шёл на 7000, intersync на 7001.

| Компонент | Default порт | Фактически использует |
|-----------|-------------|----------------------|
| `lsl-bandpower-osc.py` | **7000** | 7000 (если не указан `--osc-port`) |
| `lsl-intersync-osc.py` | **7001** | 7001 (если не указан `--osc-port`) |
| `osc-bridge.py` | **7002** | 7002 |

**Влияние:** Данные не доходят до bridge. WebSocket пуст.

**Исправление:**
- [x] Все модули → порт 7002 (через `--osc-port`)

---

### 🔴 ПРОБЛЕМА 2: `demo-generator.py` обходит OSC pipeline

**Описание:** Демо-генератор подключается напрямую к WebSocket bridge, шлет JSON в обход всего OSC слоя.

**Код:**
```python
# apps/visualizer/src/demo-generator.py:13
async with websockets.connect("ws://localhost:8080") as ws:
    await ws.send(msg)  # JSON напрямую, не OSC!
```

**Влияние:** Работает только если bridge принимает WS input. Но bridge ожидает OSC UDP на 7002. Конфликт архитектур.

**Исправление:**
- [x] demo-generator deprecated — использовать `pipeline-launcher.py --mode sim` или `lsl-simulator.py`

---

### 🔴 ПРОБЛЕМА 3: Bridge слушает только `localhost`

**Описание:** OSC сервер и WebSocket сервер привязаны к `localhost`, не `0.0.0.0`.

**Исправление:**
- [x] Заменить `"localhost"` на `"0.0.0.0"` в обоих местах

---

### 🔴 ПРОБЛЕМА 4: Device ID mismatch — все устройства на person 0

**Описание:** Bandpower генерировал device_id из последних 6 символов LSL source_id. Визуализатор мапил по содержимым символам. Реальные MAC-адреса давали ID, которые все попадали на person 0.

**Исправление:**
- [x] Ввести явный mapping serial → person index (DEVICE_MAP)

---

### 🔴 ПРОБЛЕМА 5: Хрупкий source_id parsing

**Описание:** `source_id[-6:]` зависит от длины строки.

**Исправление:**
- [x] DEVICE_MAP covers most cases
- [ ] Использовать полный source_id или serial из metadata

---

### 🔴 ПРОБЛЕМА 6: `updateSimulatedData()` перезаписывает реальные данные

**Описание:** Демо-данные обновлялись в каждом кадре анимации, независимо от наличия WebSocket соединения.

**Исправление:**
- [x] Добавить флаг `wsConnected`
- [x] Вызывать `updateSimulatedData()` только когда `!wsConnected`

---

### 🔴 ПРОБЛЕМА 7: Нет graceful fallback при отсутствии LSL streams

**Описание:** Bandpower и intersync модули сразу выходили с ошибкой, если нет LSL потоков.

**Исправление:**
- [x] Добавить retry с exponential backoff (30 retries, 2s interval)

---

### 🔴 ПРОБЛЕМА 8: Bridge — "dumb proxy" без валидации

**Описание:** Bridge просто заворачивает OSC в JSON без проверки формата.

**Влияние:**
- Нет rate limiting (360+ msg/sec с 3 устройств)
- Нет heartbeat — клиент не знает, жив ли pipeline
- Нет валидации адресов

**Исправление:**
- [ ] Добавить rate limiting / throttling
- [ ] Добавить heartbeat ping/pong
- [ ] Валидировать OSC адреса перед отправкой

---

### 🔴 ПРОБЛЕМА 9: Порты разбросаны хардкодом

**Описание:** Порты и адреса разбросаны по 5+ файлам. Нет единого места конфигурации.

**Исправление:**
- [x] `pipeline-launcher.py` добавлен в `scripts/`
- [ ] Единый конфиг-файл (`pipeline-config.json` или `.env`)

---

## 3. Таблица Исправлений

| # | Проблема | Критичность | Статус | Коммит | Примечания |
|---|----------|-------------|--------|--------|------------|
| 1 | Путаница портов OSC | **КРИТИЧНАЯ** | ✅ Исправлено | 08a5fc3 | Все модули → 7002 |
| 2 | demo-generator обходит OSC | **КРИТИЧНАЯ** | ⏭️ Отложено | — | demo-generator deprecated, use launcher |
| 3 | Bridge только localhost | Высокая | ✅ Исправлено | 08a5fc3 | `0.0.0.0` |
| 4 | Device ID mismatch | **КРИТИЧНАЯ** | ✅ Исправлено | 55d606c | Explicit DEVICE_MAP |
| 5 | Хрупкий source_id | Средняя | 🟡 В процессе | — | DEVICE_MAP covers most cases |
| 6 | Demo перезаписывает WS | **КРИТИЧНАЯ** | ✅ Исправлено | 07255f3 | wsConnected + WS_TIMEOUT_MS |
| 7 | Нет retry LSL | Средняя | ✅ Исправлено | 8f1390e | 30 retries, 2s interval |
| 8 | Dumb proxy | Низкая | ⬜ Не начато | — | Rate limit + heartbeat |
| 9 | Порты хардкодом | Средняя | 🟡 В процессе | fa9d279 | pipeline-launcher.py добавлен |

**Легенда статусов:**
- ⬜ Не начато
- 🟡 В процессе
- ✅ Исправлено
- ⏭️ Отложено

---

## 4. Рекомендации

### Приоритет 1: Сделать pipeline работающим (Проблемы 1, 4, 6)

Минимальный набор исправлений для рабочего демо:

```bash
# 1. Унифицировать порт
python apps/cli/src/legacy/lsl-bandpower-osc.py --osc-port 7002
python apps/cli/src/legacy/lsl-intersync-osc.py --osc-port 7002
python apps/visualizer/src/osc-bridge.py --osc-port 7002 --ws-port 8080

# 2. Исправить device mapping в main.js
# 3. Добавить wsConnected флаг
```

### Приоритет 2: Улучшить надёжность (Проблемы 3, 7, 9)

- Bridge на `0.0.0.0`
- Retry при отсутствии LSL
- Единый конфиг

### Приоритет 3: Полировка (Проблемы 2, 5, 8)

- Удалить или переписать demo-generator
- Стабильные device ID
- Rate limiting + heartbeat

### Архитектурное решение: Единый Launcher

```bash
# Единая точка запуска
python scripts/pipeline-launcher.py --mode sim --devices 3
python scripts/pipeline-launcher.py --mode real --devices 2
```

---

## 5. Чеклист Запуска

### Текущий способ (ручной, 5-6 терминалов)

```bash
# Terminal 1: LSL Simulator (or real CLI)
python apps/visualizer/src/lsl-simulator.py
# OR: cd apps/cli && npx tsx src/core/index.ts --auto --max-devices 2 --duration 0

# Terminal 2: Band Power → OSC (НУЖЕН --osc-port 7002!)
python apps/cli/src/legacy/lsl-bandpower-osc.py --osc-port 7002

# Terminal 3: Inter-Sync → OSC (НУЖЕН --osc-port 7002!)
python apps/cli/src/legacy/lsl-intersync-osc.py --osc-port 7002 --metrics wpli plv

# Terminal 4: OSC → WebSocket
python apps/visualizer/src/osc-bridge.py --osc-port 7002 --ws-port 8080

# Terminal 5: HTTP Server
cd apps/visualizer && python -m http.server 3000
```

### Будущий способ (единый launcher)

```bash
# Один терминал
python scripts/pipeline-launcher.py --mode sim --devices 3
# Открыть http://localhost:3000
```

### Проверка работоспособности

- [ ] LSL Simulator создаёт 3 потока
- [ ] Bandpower находит потоки и подключается
- [ ] Bandpower шлёт OSC на порт bridge
- [ ] Intersync находит потоки и подключается
- [ ] Bridge получает OSC пакеты
- [ ] Bridge принимает WebSocket соединение
- [ ] Browser подключается к ws://localhost:8080
- [ ] Визуализатор показывает данные (не demo!)
- [ ] UI обновляется реальными значениями
- [ ] 3 person-а показывают разные данные

---

## Приложение: Полезные команды отладки

```bash
# Проверить LSL потоки
python -c "import pylsl; print([s.name() for s in pylsl.resolve_streams(2)])"

# Прослушать OSC
python -c "
from pythonosc.dispatcher import Dispatcher
from pythonosc.osc_server import BlockingOSCUDPServer
d = Dispatcher(); d.map('*', lambda addr, *args: print(f'{addr}: {args}'))
BlockingOSCUDPServer(('0.0.0.0', 7002), d).serve_forever()
"

# Проверить WebSocket
python -c "
import asyncio, websockets
async def test():
    async with websockets.connect('ws://localhost:8080') as ws:
        print('Connected')
        async for msg in ws:
            print(msg[:100])
asyncio.run(test())
"

# Проверить порты
netstat -an | findstr "7000\|7001\|7002\|8080"
```

---

*Аудит составлен: 2026-04-24*
*Последнее обновление: 2026-04-25*
