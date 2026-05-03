# D0 / D1 — DSP Engine: формальная приёмка

**Назначение:** runbook для дорожки **D0 / D1** из
[planned-architecture-master.md](../architecture/planned-architecture-master.md).
Скрипт-оракул: [`scripts/d0-dsp-engine-gate.ps1`](../../scripts/d0-dsp-engine-gate.ps1).

> **D0** — DSP Engine как **один процесс**, читающий до **12 LSL inlet**,
> с per-device pipeline (фильтры → bandpower → quality → artifacts) и
> recorder в **репозиторный** `var/data/sessions/`.
>
> **D1** — frame-bundle на **Gateway @ 30 Hz** (UDP `:7000`), один OSC
> bundle на тик с полным снапшотом по 12 устройствам. Реализация и
> синтетическая проверка существуют (`smoke_g0_bundle.py`); D1 здесь —
> **измерение фактической частоты на проводе**.

```
┌──────────────────────┐    ┌────────────────────────┐    ┌─────────────────┐
│ lsl-mock-generator   │    │ esp32-bridge E1/E2     │    │ DSP Engine      │
│ Neiry-mock-<mac4>    │    │ Neiry-E1-<mac4> …      │    │ main.py         │
└─────────┬────────────┘    └────────┬───────────────┘    └────┬───────┬────┘
          │                          │                         │       │
          └──────── LSL EEG outlets ─┴───────► (match by mac4) │       │
                                                               │       ▼
                                                               │   recorder
                                                               │   var/data/sessions
                                                               ▼
                                                       OSC bundle 30 Hz
                                                       UDP :7000  ──► Gateway
                                                                       │
                                                                       ▼
                                                          smoke_d1_bundle_rate
                                                          (passive sniffer)
```

## Что меняется в DSP

- **Имена LSL** — `LSLDeviceReader` теперь матчится по **mac-суффиксу**
  (последние 4 hex chars MAC, lower-case). Совпадает и с bridge
  (`Neiry-${moduleId}-${mac.slice(-5)}`), и с mock
  (`Neiry-mock-{mac4}`). Источник правды:
  [`apps/dsp-engine/src/lsl_reader.py`](../../apps/dsp-engine/src/lsl_reader.py),
  [`apps/dsp-engine/src/config.py`](../../apps/dsp-engine/src/config.py)
  (`DeviceConfig.mac_suffix`).
- **Один resolve на флот** — `LSLMultiReader.connect_all()` делает один
  `resolve_streams(timeout)` и матчит все 12 ридеров по mac-суффиксу.
  Раньше было 12 отдельных вызовов с `timeout` каждый — на пустом флоте
  ждали 12 × timeout.
- **Recorder.var/** — `SessionRecorder` резолвит относительный
  `output_dir` через `Path(__file__).resolve().parents[3]`, поэтому
  сессии всегда падают в `<repo>/var/data/sessions/<ts>_<tag>/`
  независимо от CWD. Перебивается env `DSP_RECORDER_DIR`.
- **`[stats]` лента** — `main.py` каждую секунду печатает в stdout
  машинно-читаемую строку:
  ```
  [stats] {"ts":...,"devices":{"4":{"connected":true,"streaming":true,"samples":7250},...},"connected_count":12,"streaming_count":12,"recording":true}
  ```
  Это парсит gate-скрипт (PowerShell), без введения нового HTTP endpoint.
- **`DSP_AUTO_RECORD=1`** — env-флаг, который заставляет `main.py`
  включить recorder при старте без правки `config.json`.
- **`DSP_CONNECT_TIMEOUT`** — env-флаг, перекрывающий 10 c таймаут
  начального `resolve_streams`.

## Mock-режим (без железа)

```powershell
pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode mock -Duration 30
```

Что происходит:

1. Gate пишет временный `var/temp/dsp-engine-config-d0_mock_<ts>.json`
   на основе `apps/dsp-engine/config.json` с `osc.gateway_port` =
   `-OscPort` (по умолчанию 7000), `recorder.auto_start_on_stream=true`,
   `recorder.session_tag="d0_mock_<ts>"`.
2. Стартует
   [`apps/dsp-engine/tests/lsl-mock-generator.py`](../../apps/dsp-engine/tests/lsl-mock-generator.py)
   `--n-devices 12 --name-template "Neiry-mock-{mac4}"`. Лог:
   `var/logs/d0-mock-<tag>.log`.
3. Стартует DSP `python apps/dsp-engine/src/main.py` с
   `DSP_CONFIG=<temp>` и `DSP_AUTO_RECORD=1`. Лог:
   `var/logs/d0-dsp-<tag>.log`.
4. Парсит `[stats]` — ждёт пока `connected_count >= MinConnectedDevices`
   (по умолчанию = `NDevices`), затем «качает» `Duration` секунд.
5. Запускает D1: `python smoke_d1_bundle_rate.py --port 7000 --duration 10
   --min-rate 25` — пассивный UDP listener на gateway-порту.
6. Останавливает DSP (recorder корректно закрывает файлы и сжимает CSV).
7. Валидирует `var/data/sessions/<ts>_d0_mock_<tag>/`:
   * **N** файлов `eeg_<label>_<serial>_<mac>.csv[.gz]`,
   * каждый ≥ `MinSamplesPerDevice` строк (по умолчанию 5000),
   * `bandpower.jsonl` содержит записи по всем устройствам.

### Acceptance (mock)

| Критерий | Норма |
|---|---|
| `eeg_*.csv[.gz]` файлов | = `NDevices` (12) |
| Строк в каждом EEG | ≥ 5000 за 30 c |
| `bandpower.jsonl` уникальных устройств | ≥ `MinConnectedDevices` |
| Gate exit code | 0 |
| D1 bundle rate | ≥ 25 Hz (цель 30) |

## Hybrid-режим (real E1+E2 + DSP)

```powershell
pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode hybrid -Duration 60 -OscPort 17000
```

> **`-OscPort 17000`** — если Gateway уже занимает `:7000`, он не даст
> биндить порт смок-листенером. Свободный отладочный порт перебивается
> через временный конфиг DSP, поднятый gate-скриптом.

Этапы:

1. `npm run build` для `apps/esp32-bridge`.
2. `scripts/resolve-esp32-modules.ps1 -Labels E1,E2 -ProfileOut var/temp/esp32-modules.json`.
3. `scripts/preflight-edge.ps1 -ProfilePath var/temp/esp32-modules.json -NoAutoResolve`.
4. `scripts/esp32-multi-bridge-orchestrator.ps1` в фоне (`Start-Job`),
   `-FleetPort 18890 -Duration <Duration+120>`.
5. Ожидание `fleet /health ok=true` (до `-ReadyWaitSec`, default 90 c).
6. Дальше — то же самое, что в mock: запуск DSP, парсинг `[stats]`,
   D1 sniffer, валидация recorder.
7. Gracefully гасит fleet (`/shutdown` на каждый известный port) и DSP.

> Гарнитуры **должны** быть включены и сопряжены до запуска (или
> подключите через дашборд во время `-ReadyWaitSec`). Bridge сам
> сканирует и поднимает их, если они в advertising-режиме и в реестре.

### Acceptance (hybrid)

| Критерий | Норма |
|---|---|
| Fleet `/health.ok` | true |
| `connected_count` после connect-grace | ≥ 4 (default `MinConnectedDevices` для hybrid) |
| Файлов EEG | ≥ `MinConnectedDevices` |
| Строк в EEG | ≥ `MinSamplesPerDevice` |
| D1 bundle rate | ≥ `MinBundleRate` (на свободном `-OscPort`) |
| Gate exit code | 0 |

## Параметры gate-скрипта

| Параметр | Default | Назначение |
|---|---|---|
| `-Mode` | `mock` | `mock` / `hybrid` |
| `-NDevices` | 12 | Сколько устройств из `config.json` мокать / регистрировать |
| `-Duration` | 30 | Steady-state окно записи (сек) |
| `-MinSamplesPerDevice` | 5000 | Нижняя граница строк в каждом EEG-файле |
| `-MinConnectedDevices` | 0 (auto) | mock=`NDevices`, hybrid=4 |
| `-OscPort` | 7000 | DSP→Gateway порт; смок-сниффер биндит этот же порт |
| `-MinBundleRate` | 25.0 | Hz |
| `-SkipBundleRate` | off | Пропустить D1-проверку |
| `-OrchestratorFleetPort` | 18890 | Порт fleet HTTP оркестратора (hybrid) |
| `-ReadyWaitSec` | 90 | Сколько ждать `fleet /health` (hybrid) |

## Только bundle-rate (DSP уже работает)

```powershell
python apps/dsp-engine/tests/smoke_d1_bundle_rate.py --port 7000 --duration 10 --min-rate 25
```

Если DSP отправляет в `:7000`, а Gateway тоже его слушает — оба не
прочтут трафик одновременно. Запустите смок на отладочном порту,
изменив `osc.gateway_port` в копии конфига и запустив DSP с
`DSP_CONFIG=<copy>`.

## Только mock-генератор

```powershell
python apps/dsp-engine/tests/lsl-mock-generator.py --n-devices 4
python apps/dsp-engine/tests/lsl-mock-generator.py --n-devices 12 --duration 60
```

## Артефакты

| Путь | Что внутри |
|---|---|
| `var/temp/dsp-engine-config-d0_<mode>_<ts>.json` | Конфиг DSP, изменённый gate-скриптом (gateway_port, auto-record, session_tag) |
| `var/logs/d0-dsp-<tag>.log[.err]` | stdout/stderr процесса DSP, включая `[stats]` JSON |
| `var/logs/d0-mock-<tag>.log[.err]` | stdout/stderr mock-генератора |
| `var/data/sessions/<ts>_d0_<mode>_<ts2>/` | Recorder: `metadata.json`, `eeg_*.csv[.gz]`, `bandpower.jsonl`, `quality.jsonl`, `artifacts.jsonl`, `impedance.jsonl`, `sync.jsonl` |

## Troubleshooting

| Симптом | Где смотреть | Причина / лечение |
|---|---|---|
| `[smoke_d1] FAIL: cannot bind 127.0.0.1:7000` | gate stdout | На порту уже сидит Gateway (или предыдущий смок). Перезапусти gate с `-OscPort 17000`. |
| `[d0-gate] Did not reach MinConnectedDevices in connect window` | `var/logs/d0-dsp-*.log` | Mock не успел подняться (увеличь sleep) или real bridge ещё не публикует outlets. Проверь `[Engine] Registered device …` и `[LSL] Discovered N EEG stream(s)`. |
| `[d0-gate] Only K eeg_*.csv files; need >= N` | session dir | Не все ридеры подключились. Сверь `[Main] Connection results` и mac-суффиксы из mock. |
| `[d0-gate] N EEG file(s) below MinSamplesPerDevice` | session dir | Слишком короткое окно или поток не успел стартовать. Увеличь `-Duration` или снизь `-MinSamplesPerDevice`. |
| `bandpower.jsonl only covers K device(s)` | session | OK, если `Duration < 4 s` — bandpower считается только при заполненном окне (`bandpower.window_sec=4.0`). Для 30 c всё должно быть. |
| `[Recorder] Output directory resolved to: <weird>` | DSP stdout | Проверь `DSP_RECORDER_DIR` (env override) и что `recorder.output_dir` в конфиге — относительный путь. |
| Hybrid: `Fleet /health not ok within 90s` | gate stdout | Bridges не поднялись. Запусти руками `scripts/run-e1e2-edge-from-zero.ps1` чтобы воспроизвести и увидеть логи мостов. См. [`docs/ops/com-port-lock-protocol.md`](com-port-lock-protocol.md). |
| Hybrid: 0 inlets подключилось | DSP лог | Гарнитуры не начали стримить. Проверь LED ESP (см. [`esp32-led-indication.md`](esp32-led-indication.md)) — должна быть `STREAMING_*`. |
| `[Recorder] Compressed eeg_*.csv` зависает | DSP stop | `Stop-Process -Force` мог прервать compress. Возьми `.csv` если есть, либо `.csv.gz`. Смок-валидатор поддерживает оба. |

## Связанные документы

- Мастер-план: [`docs/architecture/planned-architecture-master.md`](../architecture/planned-architecture-master.md) §6.3
- E1 multi-bridge: [`docs/ops/e1-multi-bridge.md`](e1-multi-bridge.md)
- ESP реестр: [`docs/ops/esp32-edge-registry.md`](esp32-edge-registry.md)
- E2 наблюдаемость: [`docs/ops/e2-edge-observability.md`](e2-edge-observability.md)
- Run-e1e2: [`scripts/run-e1e2-edge-from-zero.ps1`](../../scripts/run-e1e2-edge-from-zero.ps1)
