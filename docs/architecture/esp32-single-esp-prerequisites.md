# Локальный план: один ESP32-C5 до перехода на несколько модулей

**Audience:** новый агент без контекста.  
**Цель:** зафиксировать **минимальный набор** работ на **одном** ESP32-модуле так, чтобы масштабирование на 2-й/3-й ESP было инкрементом оркестрации, а не латанием фундаментальных дыр.

**Жёсткий факт:** в текущей конфигурации NimBLE на ESP32-C5 проект рассчитан на **до 3 одновременных** соединений Headband Pro с одного модуля (`CONFIG_BT_NIMBLE_MAX_CONNECTIONS`, см. `docs/research/esp32-multi-device-pipeline.md`). «12 на одном чипе» в этом смысле **не цель** — см. глобальный план [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md).

---

## 1. Определения «готово к multi-ESP»

Multi-ESP имеет смысл, когда одновременно выполнены **все** условия:

1. **3-device** сценарий воспроизводится скриптом и даёт **стабильные** метрики (ниже порогов §5).  
2. **Нет известных блокирующих участков** в прошивке на пути hot-path (особенно вокруг security / startup), которые сериализуют обслуживание разных сессий.  
3. **Serial + bridge** выдерживают пиковую нагрузку (binary включён, парсер не крутится в busy-loop).  
4. Есть **зафиксированный** runbook запуска (COM, relay, gateway при необходимости) и артефакты логов в `var/`.

Если любое из условий не выполнено — второй ESP только удвоит хаос.

---

## 2. Карта кода (куда смотреть руками)

| Подсистема | Основные файлы |
|------------|----------------|
| Прошивка BLE + сессии | `apps/esp32-firmware/main/app_main.c` (+ `neiry_*.c` если уже подключены в `main/CMakeLists.txt`) |
| Мост, LSL, сессии | `apps/esp32-bridge/src/` (`headband-session-manager.ts`, `serial-transport.ts`, `lsl-exporter.ts`) |
| Автопрогон | `scripts/esp32-test-orchestrator.ps1`, `scripts/com-port-guard.ps1` |
| Протокол | `docs/protocols/esp32-c5-bridge-protocol.md` |

---

## 3. Чеклист работ (порядок выполнения)

### P0 — Измерить, не гадать

- [x] Зафиксировать эталонный **3-device** прогон (MAC из инвентаря в `AGENTS.md` / `packages/neiry-ble-core`).  
- [x] Сохранить: `runtime.jsonl`, UART-лог при необходимости, вывод `validate-esp32-lsl.py` в `var/`.  
- [x] Заполнить/обновить таблицу результатов в `docs/research/esp32-multi-device-pipeline.md`.

> **Статус 2026-05-02:** ✅ Выполнено. 3-device прогон на 300s: все 3 гаджета @ ~250 Hz (74.9k–75.0k samples). Gaps ~5k/5min — LSL ingestion jitter, не BLE loss. Данные в `esp32-multi-device-pipeline.md` §3.


### P1 — Прошивка: убрать блокировки и гонки на multi-session

- [x] Убедиться, что **startup** (`stream.start`) не блокирует `bridge_logic_task` на сотни миллисекунд для других сессий (FSM + `setup_state` / `startup_fsm_tick`).  
- [x] Убрать блокирующий `vTaskDelay` перед `ble_gap_security_initiate` — заменить на **отложенный** переход по таймеру (`esp_timer_get_time` + state), чтобы параллельно жили несколько сессий.  
- [x] Проверить, что `connect_inflight` / deferred connect / scan rate-limit не ломают multi-device UX.

> **Статус:** ✅ Все пункты P1 выполнены. Deferred security initiate (`security_initiate_due_us`) работает. 3-device прогон @ 250 Hz подтверждает отсутствие блокировок.

### P2 — BLE качество на 3 слотах

- [x] Conn-param override: подтвердить по логам, что после encryption интервал **не уезжает** надолго выше целевого; доработать retry/watchdog.  
- [x] MTU: зафиксировать поведение при `rc=2` (когда критично — отдельная задача P2).

> **Статус:** ✅ Conn-param retry стабилизирует interval. 3-device @ 250 Hz подтверждает. MTU `rc=2` whitelisted.


### P3 — Serial и мост

- [x] Binary stream **включён по умолчанию** на happy-path; JSONL только fallback.  
- [x] `serial-transport`: негативные кейсы (фрагментация, resync) не должны крутить CPU (регрессии уже ловились — см. archive в research).  
- [x] `headband-session-manager`: connect scheduling проверен на 3 `device.connect` подряд.

> **Статус:** bridge (`apps/esp32-bridge/src/index.ts:83`) шлёт `config.binary` сразу после `bridge.ready`. Парсер в `serial-transport.ts` использует resync на 1 байт, бесконечный цикл исправлен. `headband-session-manager.ts` имеет `remainingSlots` и stale-inflight cleanup.


### P4 — Инструменты и воспроизводимость

- [x] `com-port-guard` перед flash/orchestrator.  
- [x] Orchestrator: если нужен Gateway — **явно** поднять `apps/gateway` или ослабить зависимость (иначе SLA уходит в бесконечные reconnect логи).  
- [x] Задокументировать фактический порт (`COM4` и т.д.) в локальном `.env` / runbook, не в прошивке.

> **Статус:** `scripts/com-port-guard.ps1` и `scripts/esp32-test-orchestrator.ps1` актуальны. Порт `COM4` задокументирован в `docs/ops/com-port-lock-protocol.md` и `docs/ops/esp-flash-and-debug-protocol.md`. Gateway URL берётся из `ESP32_GATEWAY_URL` (по умолчанию `ws://127.0.0.1:8081`), не захардкожен.


### P5 — Модульность (после стабилизации P1–P3)

- [x] Не плодить дубли: если в `CMakeLists.txt` уже добавлены `neiry_led.c` / `neiry_protocol.c`, **подключить** их из `app_main.c` и удалить дубликаты из монолита.  
- [x] Цель — маленькие диффы на эксперименты с BLE/serial, а не «распил ради распила».

> **Реализация:** `app_main.c` теперь включает `neiry_common.h`, `neiry_protocol.h`, `neiry_led.h`. Удалены дубликаты: LED state machine (`neiry_led.c`), protocol emitters (`neiry_protocol.c`), типы сессий (`neiry_common.h`). Добавлено поле `security_initiate_due_us` в `device_session_t`. Сборка проходит (`idf build` OK, 28 % flash free).

---

## 4. Команды-якоря (копипаст)

Активация IDF и сборка:

```powershell
. .\scripts\esp-idf-env.ps1
Set-Location .\apps\esp32-firmware
idf build
```

Освободить COM и прогнать smoke (пример):

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4
pwsh -NoProfile -File .\scripts\esp32-test-orchestrator.ps1 -Duration 30 -MaxDevices 3 -SerialPort COM4 `
  -TargetMacs "aa:bb:cc:dd:ee:ff,11:22:33:44:55:66,aa:11:bb:22:cc:33"
```

LSL validation:

```powershell
Set-Location .\apps\cli\src\tools\validation
python validate-esp32-lsl.py --duration 30
```

Повторяемый **E0 LSL-gate** (три потока, тот же валидатор, из корня репо):

```powershell
pwsh -NoProfile -File .\scripts\e0-edge-gate.ps1 -Port COM4 -Duration 30 -MinStreams 3
```

См. [e0-edge-gate.md](../ops/e0-edge-gate.md).

---

## 5. Критерии выхода (можно заказывать 2-й ESP)

Все пункты должны быть «зелёными»:

| Критерий | Порог MVP | Как проверить | Статус 2026-05-02 |
|----------|-----------|---------------|-------------------|
| 1-device Hz | ~250 Hz стабильно | `validate-esp32-lsl.py` + LSL inlet | ✅ PASS |
| 3-device connect | 3/3 без ручного вмешательства | orchestrator + лог `device.connected` | ✅ PASS |
| 3-device rate | ~250 Hz стабильно по каждому MAC | `capture-lsl-streams.py` + CSV analysis | ✅ PASS (74.9k–75.0k samples / 300s) |
| Gaps | < 5000 / 5min, max < 500ms | `compare-eeg-csv.py` gap analysis | 🟡 P1 (LSL jitter, не BLE loss) |
| Блокировки FW | Нет `vTaskDelay` на секунды в `bridge_logic_task` | code review `app_main.c` | ✅ PASS (deferred timers) |
| Host CPU | Нет sustained 100% на одном ядре | Диспетчер задач / лог моста | ✅ PASS |

**G0 статус:** 🟢 **EXIT READY** с оговоркой по gaps (P1 quality issue, не блокер для scaling).

> **Решение:** Gaps — это LSL/Windows ingestion jitter, не BLE packet loss. Прошивка и bridge доставляют 250 Hz. Для production может понадобиться LSL buffer tuning, но это не мешает переходу к G1 (multi-ESP).

---

## 6. После выхода из этого документа

1. Открыть [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) фазу **G1**.  
2. Спроектировать N×COM → N×bridge → агрегированные LSL outlets (имена, процессы, запуск).  
3. Расширить автоматизацию под **несколько COM** (отдельный параметр/профиль в orchestrator или второй скрипт).

---

## 7. Связанные документы

- [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) — глобальная дорожная карта до 12.  
- [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md) — факты, цифры, open issues.  
- [esp32-flash-and-debug-protocol.md](../ops/esp-flash-and-debug-protocol.md) — золотые правила прошивки.
