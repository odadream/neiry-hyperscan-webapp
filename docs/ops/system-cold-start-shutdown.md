# Холодный старт и полное выключение лабораторного контура

Операторская последовательность для стека **Gateway + Dashboard + ESP32 fleet** (лаунчер [`scripts/start-services.ps1`](../../scripts/start-services.ps1) по умолчанию). Цель — стабильная нумерация COM-портов, отсутствие «залипших» гарнитур после обрыва BLE и безопасное освобождение USB до выключения ПК.

**Сквозной лог цикла** (`runId`, `ui.jsonl`, `note.ps1`, отчёт): [`cycle-logging.md`](cycle-logging.md).

См. также: [`refactor-esp32-primary-pipeline.md`](refactor-esp32-primary-pipeline.md), [`com-port-lock-protocol.md`](com-port-lock-protocol.md), [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md), [`AGENTS.md`](../../AGENTS.md).

---

## Какой сценарий выбрать

| Сценарий | Когда | Лаунчер | Логи цикла |
|----------|--------|---------|------------|
| **Production** | Площадка, стек уже отлажен; нужен минимум артефактов. | `.\scripts\start-services.ps1 -NoCycle` (остальные флаги как обычно). | **Выключены** — нет `NEIRY_RUN_ID`, нет папки `var/logs/cycle/<runId>/`. |
| **Debug** | После правок в коде/железе; нужно «смотри лог — анализируй» за один прогон. | `.\scripts\start-services.ps1` **без** `-NoCycle` (поведение по умолчанию). | **Включены** — см. [`cycle-logging.md`](cycle-logging.md). |

---

## Автоматизация лабораторного контура (Windows, fleet ESP + гарнитуры 4–7)

Один вход вместо длинной ручной цепочки **D1–D9** (питание гарнитур и USB ESP по-прежнему делает оператор).

| Цель | Команда |
|------|---------|
| **Preflight BLE** (реклама всех меток из `--expect-colors`, по умолчанию `4,5,6,7`) + resolve COM→E* + партиция `targetMacs` + старт стека с логом цикла | `pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale` |
| Только старт с уже готовым профилем и **без** лога цикла | `.\scripts\start-services.ps1 -KillStale -NoCycle -ApplyHeadsetPartition` |

**Зачем партиция:** без поля `targetMacs` в `var/temp/esp32-modules.json` три моста ESP одновременно пытаются подключить одни и те же MAC — часть гарнитур «не стартует». Карта MAC по меткам **E1/E2/E3** задаётся в [`docs/devices/esp32-lab-headset-partition.json`](../devices/esp32-lab-headset-partition.json); скрипт [`scripts/merge-esp32-target-partition.ps1`](../../scripts/merge-esp32-target-partition.ps1) записывает её в профиль. Отдельная проверка рекламы: `python .\scripts\scan-and-register-devices.py --timeout 15 --expect-colors 4,5,6,7`.

### Двухфазный debug: один раз «проверить», затем полная нагрузка

Цель — **сначала** пройти цепочку без лишних окон и без нагрузки на BLE/ESP, **потом** поднять весь стек с максимумом гарнитур (до **9 одновременных BLE-слотов**: 3 ESP × до 3 гарнитур на плату — см. профиль `maxDevices`).

| Фаза | Задача | Команда (корень репо) |
|------|--------|------------------------|
| **0 — Preflight** | Реклама BLE по меткам, актуальный `esp32-modules.json`, запись `targetMacs`, **без** Gateway/Dashboard/оркестратора. | `pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -PreflightOnly -ResolveEsp` (+ при необходимости `-ExpectColors …`, `-PartitionPath …`) |
| **1 — Дымовой стек** | Проверить цикл логов + WS + дашборд **без** ESP-флота (быстро, не держит COM). | `.\scripts\start-services.ps1 -KillStale -NewCycle -NoEsp` — флаг **`-NoEsp` обязателен**; иначе в `run.json` будет `noEsp: false`, поднимется оркестратор, а **Scan** может уйти в Windows CLI (`GATEWAY_SCAN_USES_CLI`) и конфликтовать с теми же гарнитурами, что на ESP (см. `AGENTS.md`). |
| **2 — Полная нагрузка** | Все три ESP, партиция на **весь** парк гарнитур из реестра, лог цикла. | `pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale -NewCycle -ExpectColors 1,2,3,4,5,6,7 -PartitionPath .\docs\devices\esp32-lab-headset-partition.full-fleet.example.json` (или своя копия JSON после правки MAC). |

Для узкого лаба (только метки **4–7**, как раньше) оставьте параметры по умолчанию у `lab-cold-start-automation.ps1` и стандартный [`esp32-lab-headset-partition.json`](../devices/esp32-lab-headset-partition.json). Для **9 слотов** каждый MAC из парка должен встречаться **ровно в одном** `byEdgeLabel` (не дублировать между E1–E3); при появлении гарнитур **8–9** в `devices.ts` допишите их в JSON (часто в **E3** до баланса 3+3+3).

**После фазы 2** (дашборд открыт, стек с ESP): на дашборде соблюдайте тот же порядок, что в § **A** — **A7** (проверка чипа **ESP fleet** и строк **E1–E3**), при необходимости **Start fleet**, затем сценарий **A8** (**targetMacs** → **Connect All** → **Start All**). Не жмите **Connect All** до готовности флота и партиции MAC.

---

## Исходное состояние («всё выключено»)

- ПК выключен.
- ESP32 **не** подключены к USB (или ПК был выключен до их подключения — эквивалентно).
- Гарнитуры Neiry Headband Pro выключены (нет рекламы BLE).
- Опционально: Orange Pi / второй хост не используется в этой последовательности.

---

## A. Холодный старт — Production

Выполняйте шаги **по порядку**. Логи цикла **не** ведутся (`-NoCycle`).

| Шаг    | Действие                                                                                                                            | Зачем                                               |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **A1** | Включить ПК, дождаться полной загрузки Windows и входа в сессию.                                                                    | Драйверы USB Serial/JTAG, стабильная нумерация COM. |
| **A2** | Подключить каждый ESP32-C5 devkit к **своему** USB-порту (профиль `var/temp/esp32-modules.json`).                                   | Перечисление на «живом» хосте.                      |
| **A3** | Включить гарнитуры (короткое нажатие питания).                                                                                      | Реклама BLE к моменту сканирования централью.       |
| **A4** | Терминал в корне репозитория. При смене портов / нет профиля: `.\scripts\resolve-esp32-modules.ps1` или лаунчер с `-ResolveEsp`.    | Актуальный `esp32-modules.json`.                    |
| **A5** | `.\scripts\start-services.ps1 -KillStale -NoCycle` (+ `-WithDsp` при необходимости). **Без** `-WithCli`, если не нужен Windows BLE. | Gateway + Dashboard + ESP fleet.                    |
| **A6** | Открыть дашборд (URL из окна Vite). Проверить индикатор WebSocket.                                                                  | Связь с Gateway.                                    |
| **A7** | Панель **System Status** (справа): чип **ESP fleet**, блок **ESP Fleet** — см. [§ ниже](#dashboard-system-status-esp). | Убедиться, что флот поднят и мосты живы.            |
| **A8** | Верхняя панель (**Scan**, **Connect All**, **Start All**, …) — см. [§ ниже](#dashboard-global-bar-esp). | Подключение и стрим через ESP (не Windows BLE).     |

<a id="dashboard-system-status-esp"></a>

#### Дашборд: System Status и ESP Fleet (A7, D11)

В интерфейсе **нет** отдельных надписей `espNodes`, `healthy`, `silenceMs` — это поля сообщения **`gateway.health.v1`** (протокол / логи). На экране смотрите эквиваленты:

1. Справа от заголовка **System Status** — моноширинный чип: **`ESP fleet: idle`** или **`ESP fleet: N/M healthy`** (при деградации возможна пометка **`(silence>4s)`**). Рядом — **`gateway live`** при связи с Gateway по WebSocket.
2. В секции **ESP Fleet** — для каждого узла **E1**, **E2**, **E3**: статус **`ok`** или **`down`** (это **`espNodes[n].healthy`** в JSON), затем время вида **`250 ms`** / **`1.2 s`** — **тишина** с последнего трафика (**`silenceMs`**; подсказка при наведении — «silence»). Также отображаются control-порт, счётчики соединений, прошивка, registry — для углублённой диагностики.
3. Если лаунчер не поднял оркестратор или вы использовали сценарий без ESP — кнопки **Start fleet** / **Stop fleet** в этой же секции.

**Сноска для отчётов:** в JSON это массив **`espNodes[]`**, поля **`.healthy`**, **`.silenceMs`**.

<a id="dashboard-global-bar-esp"></a>

#### Дашборд: глобальная панель — ESP-primary (A8, D12)

Типичный лабораторный лаунчер **без** `-WithCli`. Семантика команд и Gateway: [`refactor-esp32-primary-pipeline.md`](refactor-esp32-primary-pipeline.md).

1. **Профиль** `var/temp/esp32-modules.json` должен содержать **`targetMacs`** (партиция MAC по ребрам E1–E3). Без этого **Connect All** не будет отправлять `device.connect` на мосты. Запись: [`scripts/merge-esp32-target-partition.ps1`](../../scripts/merge-esp32-target-partition.ps1) или шаг preflight в [`lab-cold-start-automation.ps1`](../../scripts/lab-cold-start-automation.ps1).
2. **Флот:** если чип **ESP fleet** показывает **`idle`** или узлы **`down`** — сначала поднимите оркестратор: кнопка **Start fleet** в **System Status → ESP Fleet** (или полный перезапуск через лаунчер с ESP). Дождитесь **`ESP fleet: N/M healthy`** (N > 0) и **`ok`** по нужным ребрам.
3. **Connect All** (верхняя панель) — **после** готовности флота и наличия **`targetMacs`**.
4. **Start All** — запуск стрима на ESP (если мост ещё не начал поток сам). Без `-WithCli` не ожидайте автоматического подъёма Windows BLE CLI.
5. **Scan** — без `-WithCli` **не** выполняет видимый BLE-скан в Windows; ответ **command.ack** может содержать текст про ESP-primary. Карточки устройств появляются из событий ESP/Gateway, а не из Scan.

В режиме **Debug** дополнительно: панель **Operator note**, поле **Step** → **Mark step** — события `ui.event.v1` в `ui.jsonl` ([`cycle-logging.md`](cycle-logging.md)).

---

## A'. Холодный старт — Debug (активное логирование)

Логи цикла **включены** по умолчанию: **`start-services.ps1` без `-NoCycle`**. Если до лаунчера вы уже писали **`note.ps1`**, создавался **`cycle-begin.ps1`** или остался `current.json`, лаунчер **повторно использует этот же `runId`** (видно строкой **`Cycle: reusing existing runId=…`**). Новый цикл принудительно: **`.\scripts\start-services.ps1 -NewCycle`** (после `cycle-end.ps1` или когда `current.json` отсутствует — он и так будет новым).

### A'.1 Одна таблица — всё по порядку (не переключайтесь на Production)

| №       | Карта Production | Что делать в Debug                                                                                                                                                                                                                                                |
| ------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D0**  | —                | При необходимости **до USB**: перепрошить / подготовить COM — [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md); при блокировке порта **`.\scripts\com-port-guard.ps1 -Port COMx -ControlPort 18777`** (подставьте свой COM).                  |
| **D1**  | A1               | ПК включён, сессия Windows.                                                                                                                                                                                                                                       |
| **D2**  | —                | Если меняете **соответствие наклеек ESP ↔ MAC** или новая плата: **`.\scripts\esp32-edge-lab-wizard.ps1 -Register`** (и новая метка **E4+** — сначала JSON, см. § **C**). Закоммитьте **`esp32-edge-registry.json`**.                                             |
| **D3**  | —                | Если новая/перенумерованная **гарнитура**: **`.\scripts\headset-lab-wizard.ps1`** *или* `python .\scripts\scan-and-register-devices.py --wizard` / **`--register`**. Коммит `devices.ts` + `hotswap/state.py`.                                                    |
| **D4**  | —                | **`note.ps1` рано (A2, A4):** при отсутствии цикла он **сам** вызывает **`cycle-begin.ps1`**. Явный ручной старт: **`.\scripts\cycle-begin.ps1 [-Tag "…"]`**. Отключить автосоздание цикла в `note.ps1`: **`-NoAutoCycle`**.                                      |
| **D5**  | A2               | Подключить **все** ESP к USB (**порядок не важен**; COM плавают).                                                                                                                                                                                                 |
| **D6**  | —                | (Рекомендуется) заметка по факту: **`note.ps1 -Step A2 -Text "…"`** — COM/порядок USB, кто куда.                                                                                                                                                                  |
| **D7**  | A3               | Включить гарнитуры (реклама BLE).                                                                                                                                                                                                                                 |
| **D8**  | A4               | **Карта COM → E\***: **`.\scripts\resolve-esp32-modules.ps1`** *или* тот же шаг внутри лаунчера **`.\scripts\start-services.ps1 -ResolveEsp`**. Опционально профиль: **`.\scripts\preflight-edge.ps1`** (см. [`esp32-edge-registry.md`](esp32-edge-registry.md)). |
| **D9**  | A5               | Поднять стек: **`.\scripts\start-services.ps1 -KillStale`** + нужные флаги (таблица ниже). **Не** `-NoCycle`. Увидеть **`Cycle: runId=…`** или **`reusing existing`**.                                                                                            |
| **D10** | A6               | Дашборд (URL из окна Vite), WebSocket **connected**.                                                                                                                                                                                                              |
| **D11** | A7               | Как **A7**: [§ «Дашборд: System Status и ESP Fleet»](#dashboard-system-status-esp) (чип **ESP fleet**, **ok**/**down**, тишина).                                                                                                                                    |
| **D12** | A8               | Как **A8**: [§ «Глобальная панель — ESP-primary»](#dashboard-global-bar-esp) (**targetMacs** → **Start fleet** при необходимости → **Connect All** → **Start All**). Плюс **Operator note** / **Mark step** (`ui.event.v1` в `ui.jsonl`).                        |

**Флаги лаунчера (часто нужны в отладке)** — добавляйте к **`start-services.ps1`**:

| Флаг                | Назначение                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **`-ResolveEsp`**   | Пересобрать `var/temp/esp32-modules.json` через `resolve-esp32-modules.ps1` даже если файл есть.                                    |
| **`-WithDsp`**      | Поднять DSP engine; при необходимости **`-DspDelaySec N`**.                                                                         |
| **`-WithCli`**      | Windows BLE CLI — **не** вместе с теми же гарнитурами на ESP; см. `AGENTS.md`.                                                      |
| **`-NoEsp`**        | Только Gateway + Dashboard (headless / без оркестратора мостов).                                                                    |
| **`-CycleTag "…"`** | Тег в `run.json` (поиск в отчётах).                                                                                                 |
| **`-NewCycle`**     | Новый `runId`, игнорировать текущий `current.json` (две сессии подряд с чистым логом без `cycle-end` — см. ниже «типичные хвосты»). |

**Типичные хвосты и артефакты**

| Когда | Что проверить |
|--------|----------------|
| После старта (D9+) | **`var/logs/cycle/<runId>/ui.jsonl`** — **`ui.event.v1`** и команды с дашборда; **`var/logs/gateway/run-*.jsonl`** — `_meta` с тем же **`runId`**. |
| Ранние заметки | **`note.ps1`** до первого сообщения Gateway пишет только в **`operator.jsonl`** — нормально; при **reuse** они остаются в том же **`cycle-<…>/`**, что и стек после D9. |
| Новый цикл следующим утром | Обычно после **`stop-services`** файл **`current.json`** уже удалён — следующий **`start-services`** получит **новый** `runId`. Если **`current.json` висит** (редкий обрыв) — удалите вручную после архива или используйте **`cycle-end.ps1`** / **`start-services.ps1 -NewCycle`**. |

**`-WithCli`:** не смешивайте с ESP на тех же гарнитурах без необходимости; см. [`AGENTS.md`](../../AGENTS.md).

**Прошивка ESP:** до прошивки — `stop-services`, освободить COM — [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md).

---

## B. Плавное выключение — Production

Логи цикла нет (`-NoCycle` при старте **или** просто не анализируете `var/logs/cycle`).

| Шаг     | Действие                                                                           | Зачем                                       |
| ------- | ---------------------------------------------------------------------------------- | ------------------------------------------- |
| **B1**  | **Stop** / **Stop All** на стримах.                                                | Корректный выход из streaming.              |
| **B2**  | Остановить **запись сессии**.                                                      | Целостность `var/data/`.                    |
| **B3**  | При `-WithDsp`: остановить DSP по runbook.                                         | Правило **один родитель pylsl** на Windows. |
| **B4**  | **Stop fleet** в дашборде **или** `.\scripts\stop-services.ps1`.                   | Fleet shutdown, COM свободен.               |
| **B5**  | При `-WithCli`: **Disconnect All** / **Release**.                                  | Снять BLE/IPC.                              |
| **B6**  | Закрыть вкладки дашборда.                                                          | WS отвалится — нормально.                   |
| **B7**  | Убедиться, что окна Neiry завершились; при зависании — `stop-services.ps1 -Force`. | Не дергать USB при открытом COM.            |
| **B8**  | Выключить гарнитуры (при необходимости долгое нажатие ~5 с).                       | Сброс «залипшего» BLE при аномалиях.        |
| **B9**  | Отсоединить USB ESP.                                                               | После B4/B7.                                |
| **B10** | **Shut down** ПК из ОС.                                                            | Корректное завершение ФС.                   |

---

## B'. Плавное выключение — Debug

Те же действия B1–B10, что и в Production, ниже — **единая очередность отладочных добавок** без переключения между таблицами.

### B'.1 Одна таблица — выключение + цикл отчёта

| № | Карта Production | Что добавить в Debug |
|---|------------------|-----------------------|
| **DW1** | B1–B3 | При странном состоянии — **`note.ps1 -Step B4 …`** перед остановкой стека (индикация ESP/гарнитуры, последний `healthy`). |
| **DW2** | B4 | **`.\scripts\stop-services.ps1`** — по умолчанию дописывает маркер в **`ui.jsonl`**, вызывает **`cycle-report.ps1`**, удаляет **`current.json`**. Посмотреть **`var/logs/cycle/<runId>/report.md`** и **`merged.jsonl`** — [`cycle-logging.md`](cycle-logging.md). |
| **DW3** | — | Отчёт **не** нужен этим stop: **`.\scripts\stop-services.ps1 -NoReport`**. |
| **DW4** | — | Цикл закрыть **без** остановки оркестратора (очень редко): **`.\scripts\cycle-end.ps1`** — тоже триггерит **`cycle-report.ps1`** (поведение как конец цикла). |
| **DW5** | B5–B10 | Без изменений относительно Production (`-WithCli`, гарнитуры, USB ESP, shutdown ОС). |

Пример заметки перед остановкой:

```powershell
pwsh -NoProfile -File .\scripts\note.ps1 -Step B4 -Text "перед stop: espNodes healthy, гарнитура 2 всё ещё solid green" -Tags headset-2,B4-pre-stop
```

---

## C. Реестр ESP (E1…) и гарнитур — визарды (**вне** ежедневных шагов A/B)

Запускайте **до** холодного старта раздела A либо в отдельном окне, когда физический парк меняется, перепутаны наклейки или нужен новый узел Headband в коде.

| Задача                                                                                                                                   | Мастер                                                                                                                                                                | Памятка                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| На корпусах плат перепутаны **E1/E2/E3** (метка не соответствует `ESP32_MODULE_ID`/bridge.ready) или нужно записать **`baseMac` заново** | `pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register`                                                                                                 | Один USB на шаг; дочитать [`esp32-edge-registry.md`](esp32-edge-registry.md), затем при необходимости `resolve-esp32-modules.ps1` и коммит `esp32-edge-registry.json`. Частично: `-Labels @('E2','E3')`.                                                                                                                                                     |
| **Новая плата** с меткой **E4+**                                                                                                         | Сначала добавьте запись с новой меткой в [`docs/devices/esp32-edge-registry.json`](../devices/esp32-edge-registry.json), затем тот же **`-Register`** для снятия MAC. | Пустое/фиктивное `baseMac` недопустимо как долгая «заглушка» — доведите wizard до успешного `read_mac`.                                                                                                                                                                                                                                                      |
| **Новая гарнитура**, смена **операторского номера** (поле `color` в коде), «серийник → MAC без ручного ввода MAC»                        | `pwsh -NoProfile -File .\scripts\headset-lab-wizard.ps1`                                                                                                              | Серийный номер с упаковки/корпуса; гарнитура **одна включена**, реклама BLE активна (мигание LED). Альтернатива: общий скан [`scan-and-register-devices.py`](../../scripts/scan-and-register-devices.py) (`--timeout`, при необходимости `--register --label-start N`). Полевой канал см. [`ble-device-discovery.md`](../protocols/ble-device-discovery.md). |

После любых правок реестров: **остановите мосты** (`stop-services` или хотя бы не держите COM мостами), пересмотрите дифф, `npm`/сборку по подсказкам скрипта, затем переходите к разделу A.

---

## Быстрая шпаргалка

| Фаза | Production | Debug |
|------|------------|--------|
| Старт | `start-services.ps1 -KillStale -NoCycle` (+ при fleet **`-ApplyHeadsetPartition`**) | См. **«Двухфазный debug»** выше: `lab-cold-start-automation.ps1 -PreflightOnly`, затем при необходимости `-NoEsp`, затем полный лаунчер; либо `lab-cold-start-automation.ps1 -KillStale` (+ `note.ps1` / Step / Operator note) |
| Стоп | `stop-services.ps1` | То же → автоматически `report.md` |
| Лог | Только обычные логи приложений | `var/logs/cycle/<runId>/` + [`cycle-logging.md`](cycle-logging.md) |
| Реестр ESP / гарнитур (редко) | § **C**: `esp32-edge-lab-wizard.ps1`, `headset-lab-wizard.ps1` | То же |

**Не делать:** выдёргивать ESP из USB при работающих мостах.
