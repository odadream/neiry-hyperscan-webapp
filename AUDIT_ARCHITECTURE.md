# Аудит Архитектуры Neiry Hyperscan Pipeline

**Дата аудита:** 2026-04-24
**Версия:** restructure/monorepo @ 523f3f6
**Статус:** Активный — исправления в процессе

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
│  │                    apps/cli/src/index.ts (Node.js)                   │  │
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
│  │  Port: 7000*    │ │  Port: 7001*    │ │  (creates LSL)  │            │
│  │  *default       │ │  *default       │ │                 │            │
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

| Компонент | Файл | Язык | Роль |
|-----------|------|------|------|
| CLI App | `apps/cli/src/index.ts` | TypeScript/Node.js | BLE → CSV + LSL |
| LSL Bridge | `apps/cli/src/lsl-bridge.py` | Python | JSON stdin → LSL Outlet |
| LSL Exporter | `apps/cli/src/lsl-exporter.ts` | TypeScript | Управляет Python bridge |
| Band Power | `apps/cli/src/tools/lsl-bandpower-osc.py` | Python | LSL → FFT → OSC |
| Inter-Sync | `apps/cli/src/tools/lsl-intersync-osc.py` | Python | LSL → PLV/wPLI → OSC |
| OSC Bridge | `apps/visualizer/src/osc-bridge.py` | Python | OSC UDP → WebSocket JSON |
| Visualizer | `apps/visualizer/src/main.js` | JavaScript | WebSocket → Three.js |
| LSL Simulator | `apps/visualizer/src/lsl-simulator.py` | Python | Fake EEG → LSL |
| Demo Generator | `apps/visualizer/src/demo-generator.py` | Python | Fake data → WebSocket |

---

## 2. Критические Проблемы

### 🔴 ПРОБЛЕМА 1: Путаница с портами OSC

**Описание:** Каждый модуль использует свой порт по умолчанию. Bridge слушает на 7002, но bandpower шлет на 7000, intersync на 7001.

| Компонент | Default порт | Фактически использует |
|-----------|-------------|----------------------|
| `lsl-bandpower-osc.py` | **7000** | 7000 (если не указан `--osc-port`) |
| `lsl-intersync-osc.py` | **7001** | 7001 (если не указан `--osc-port`) |
| `osc-bridge.py` | **7002** | 7002 |

**Код:**
```python
# lsl-bandpower-osc.py:356
parser.add_argument("--osc-port", type=int, default=7000)

# lsl-intersync-osc.py:443
parser.add_argument("--osc-port", type=int, default=7001)

# osc-bridge.py:93
parser.add_argument("--osc-port", type=int, default=7002)
```

**Влияние:** Данные не доходят до bridge. WebSocket пуст.

**Исправление:**
- [ ] Вариант A: Все модули → порт 7002 (через `--osc-port`)
- [ ] Вариант B: Bridge слушает 2 порта (7000 + 7001)
- [ ] Вариант C: Единый конфиг-файл с портами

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
- [ ] demo-generator должен слать OSC UDP на порт bridge
- [ ] ИЛИ bridge должен иметь 2 входа: OSC UDP + WS input
- [ ] ИЛИ удалить demo-generator, использовать только lsl-simulator

---

### 🔴 ПРОБЛЕМА 3: Bridge слушает только `localhost`

**Описание:** OSC сервер и WebSocket сервер привязаны к `localhost`, не `0.0.0.0`.

**Код:**
```python
# osc-bridge.py:81
server = AsyncIOOSCUDPServer(("localhost", port), dispatcher, ...)

# osc-bridge.py:68
async with websockets.serve(ws_handler, "localhost", port):
```

**Влияние:** На Windows с несколькими сетевыми интерфейсами пакеты могут теряться. Невозможно подключиться с другого устройства в сети.

**Исправление:**
- [ ] Заменить `"localhost"` на `"0.0.0.0"` в обоих местах

---

### 🔴 ПРОБЛЕМА 4: Device ID mismatch — все устройства на person 0

**Описание:** Bandpower генерирует device_id из последних 6 символов LSL source_id. Визуализатор мапит по содержимым символам. Реальные MAC-адреса дают ID, которые все попадают на person 0.

**Код генерации ID (bandpower):**
```python
# lsl-bandpower-osc.py:336-343
def make_device_id(inlet):
    source = inlet.info().source_id()  # "fc:e3:27:df:34:61" или "neiry-sim-0"
    short = source[-6:]  # "34:61" или "sim-0"
    short = short.replace(":", "").replace("-", "").lower()  # "3461" или "sim0"
    return short
```

**Код маппинга (визуализатор):**
```javascript
// main.js:318-324
function getPersonIndex(deviceId) {
    if (deviceId.includes('0') || deviceId.includes('a')) return 0;
    if (deviceId.includes('1') || deviceId.includes('b')) return 1;
    if (deviceId.includes('2') || deviceId.includes('c')) return 2;
    return -1;
}
```

**Реальные устройства:**
| Serial | MAC | source_id | device_id | getPersonIndex |
|--------|-----|-----------|-----------|----------------|
| 822058 | fc:e3:27:df:34:61 | MAC | `3461` | 0 (содержит '0') |
| 822204 | c1:ce:e2:e5:3b:a8 | MAC | `e53ba8` | 0 (содержит 'a') |
| 820976 | c3:d3:02:0e:6a:a8 | MAC | `6aa8` | 0 (содержит 'a') |

**Влияние:** ВСЕ реальные устройства мапятся на person 0. Person 1 и 2 пустые.

**Исправление:**
- [ ] Ввести явный mapping serial → person index
- [ ] Использовать serial number из LSL metadata
- [ ] Или: использовать порядковый номер при обнаружении

---

### 🔴 ПРОБЛЕМА 5: Хрупкий source_id parsing

**Описание:** `source_id[-6:]` зависит от длины строки. Для MAC-адресов работает, для кастомных ID может дать непредсказуемый результат.

**Код:**
```python
# lsl-bandpower-osc.py:339-340
source = inlet.info().source_id()
short = source[-6:] if len(source) >= 6 else source
```

**Влияние:** Если source_id изменится (например, добавится префикс), ID сломаются.

**Исправление:**
- [ ] Использовать полный source_id или serial из metadata
- [ ] Или: хешировать source_id в стабильный short ID

---

### 🔴 ПРОБЛЕМА 6: `updateSimulatedData()` перезаписывает реальные данные

**Описание:** Демо-данные обновляются в каждом кадре анимации, независимо от наличия WebSocket соединения.

**Код:**
```javascript
// main.js:410-417
function animate() {
    requestAnimationFrame(animate);
    const dt = clock.getDelta();
    state.time += dt;
    updateSimulatedData(dt);  // ← ВСЕГДА вызывается!
    // ... uniforms update
}
```

**Влияние:** Даже если WebSocket данные приходят, они тут же перезаписываются синтетическими.

**Исправление:**
- [ ] Добавить флаг `wsConnected`
- [ ] Вызывать `updateSimulatedData()` только когда `!wsConnected`
- [ ] Добавить таймаут: если данные не приходят N секунд — fallback на demo

---

### 🔴 ПРОБЛЕМА 7: Нет graceful fallback при отсутствии LSL streams

**Описание:** Bandpower и intersync модули сразу выходят с ошибкой, если нет LSL потоков.

**Код:**
```python
# lsl-bandpower-osc.py:386-389
inlets = resolve_neiry_streams(args.lsl_timeout)
if not inlets:
    print("[ERROR] No LSL streams available. Start EEG streaming first.")
    return 1
```

**Влияние:** Нужен точный порядок запуска. Если симулятор/CLI еще не стартовал — модули падают.

**Исправление:**
- [ ] Добавить режим ожидания (wait-and-retry)
- [ ] Или: retry с exponential backoff
- [ ] Или: launcher запускает в правильном порядке

---

### 🔴 ПРОБЛЕМА 8: Bridge — "dumb proxy" без валидации

**Описание:** Bridge просто заворачивает OSC в JSON без проверки формата.

**Код:**
```python
# osc-bridge.py:42-46
def handler(addr: str, *args):
    msg = {"address": addr, "args": list(args)}
    payload = json.dumps(msg)
    websockets.broadcast(connected_clients, payload)
```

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

| Файл | Строка | Значение |
|------|--------|----------|
| `lsl-bandpower-osc.py` | 351 | `--osc-host 127.0.0.1` |
| `lsl-bandpower-osc.py` | 355 | `--osc-port 7000` |
| `lsl-intersync-osc.py` | 439 | `--osc-host 127.0.0.1` |
| `lsl-intersync-osc.py` | 443 | `--osc-port 7001` |
| `osc-bridge.py` | 93 | `--osc-port 7002` |
| `osc-bridge.py` | 94 | `--ws-port 8080` |
| `main.js` | 32 | `wsPort: 8080` |
| `demo-generator.py` | 10 | `ws://localhost:8080` |

**Влияние:** Сложность запуска, легко ошибиться.

**Исправление:**
- [ ] Создать `pipeline-config.json` или `.env`
- [ ] Все модули читают конфиг из одного места
- [ ] Или: единый launcher с аргументами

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
python lsl-bandpower-osc.py --osc-port 7002
python lsl-intersync-osc.py --osc-port 7002
python osc-bridge.py --osc-port 7002 --ws-port 8080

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

```python
#!/usr/bin/env python3
# pipeline-launcher.py

"""
Единая точка запуска всего pipeline.

Usage:
    python pipeline-launcher.py --mode sim --devices 3
    python pipeline-launcher.py --mode real
"""

import subprocess
import sys
import argparse
import json
import os

DEFAULT_CONFIG = {
    "osc_port": 7002,
    "ws_port": 8080,
    "http_port": 3000,
    "bands": ["theta", "alpha", "beta", "gamma"],
    "metrics": ["wpli", "plv"],
    "device_map": {
        "822058": 0,
        "822204": 1,
        "820976": 2,
    }
}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['real', 'sim'], default='sim')
    parser.add_argument('--devices', type=int, default=3)
    parser.add_argument('--config', default='pipeline-config.json')
    args = parser.parse_args()

    # Load or create config
    config = DEFAULT_CONFIG.copy()
    if os.path.exists(args.config):
        with open(args.config) as f:
            config.update(json.load(f))

    processes = []

    # 1. LSL Source (simulator or real CLI)
    if args.mode == 'sim':
        processes.append(subprocess.Popen([
            sys.executable, 'apps/visualizer/src/lsl-simulator.py'
        ]))
    else:
        processes.append(subprocess.Popen([
            'npx', 'tsx', 'apps/cli/src/index.ts',
            '--auto', '--max-devices', str(args.devices)
        ]))

    # 2. DSP Modules → unified OSC port
    processes.append(subprocess.Popen([
        sys.executable, 'apps/cli/src/tools/lsl-bandpower-osc.py',
        '--osc-port', str(config['osc_port']),
        '--bands', *config['bands']
    ]))

    if args.devices >= 2:
        processes.append(subprocess.Popen([
            sys.executable, 'apps/cli/src/tools/lsl-intersync-osc.py',
            '--osc-port', str(config['osc_port']),
            '--metrics', *config['metrics']
        ]))

    # 3. OSC Bridge
    processes.append(subprocess.Popen([
        sys.executable, 'apps/visualizer/src/osc-bridge.py',
        '--osc-port', str(config['osc_port']),
        '--ws-port', str(config['ws_port'])
    ]))

    # 4. HTTP Server
    processes.append(subprocess.Popen([
        sys.executable, '-m', 'http.server', str(config['http_port'])
    ], cwd='apps/visualizer'))

    print(f"Pipeline started. Open http://localhost:{config['http_port']}")
    print("Press Ctrl+C to stop")

    try:
        for p in processes:
            p.wait()
    except KeyboardInterrupt:
        print("\nStopping pipeline...")
        for p in processes:
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()

if __name__ == '__main__':
    main()
```

---

## 5. Чеклист Запуска

### Текущий способ (ручной, 5 терминалов)

```bash
# Terminal 1: LSL Simulator
python apps/visualizer/src/lsl-simulator.py

# Terminal 2: Band Power → OSC (НУЖЕН --osc-port 7002!)
python apps/cli/src/tools/lsl-bandpower-osc.py --osc-port 7002

# Terminal 3: Inter-Sync → OSC (НУЖЕН --osc-port 7002!)
python apps/cli/src/tools/lsl-intersync-osc.py --osc-port 7002 --metrics wpli plv

# Terminal 4: OSC → WebSocket
python apps/visualizer/src/osc-bridge.py --osc-port 7002 --ws-port 8080

# Terminal 5: HTTP Server
cd apps/visualizer && python -m http.server 3000
```

### Будущий способ (единый launcher)

```bash
# Один терминал
python pipeline-launcher.py --mode sim --devices 3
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
*Последнее обновление: —*
