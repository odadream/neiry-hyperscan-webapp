# Методология тестирования связи Neiry ↔ рабочий ПК (BLE)

**Цель:** сравнимые замеры при разных вариантах Bluetooth-радиоканала между гарнитурой Neiry и ПК: стабильность потока, обрывы, разведка покрытия.

**Ссылки:** инвентаризация Capsule — [neiry-capsule-ble-api-inventory.md](neiry-capsule-ble-api-inventory.md); приложение — [NeiryBleProbe](../../apps/neiry-ble-probe/README.md); схемы логов — [`ble-connectivity-session.schema.json`](../../libs/contracts/ble-connectivity-session.schema.json), [`ble-connectivity-sample-line.schema.json`](../../libs/contracts/ble-connectivity-sample-line.schema.json).

**Куда пишутся логи:** папка сессии создаётся относительно **текущей директории** в PowerShell. Если вы сделали `cd` в корень монорепозитория `neiry-hyperscan-platform`, файлы появятся в:

`out/neiry-ble-sessions/<session_id>/session.json` и `samples.jsonl`.

Если запускали exe из папки `bin\Release\...`, логи окажутся рядом с exe — см. `--out` в справочнике ниже.

---

## Перед любым сценарием

1. В Windows **Bluetooth включён**.
2. Гарнитура Neiry **заряжена** и готова по инструкции производителя (надевание, контакт).
3. Собран **NeiryBleProbe** (Release); **`NeiryBleProbe.exe`** и **`CapsuleClient.dll`** лежат **в одной папке** (см. README probe).
4. Во время сессии в окне консоли: **M** — маркер (счётчик метров или зон), **Q** — корректный конец записи.

---

## Путь к probe и монорепозиторию (скопировать при необходимости)

Подставьте свой путь, если репозиторий не на диске D:.

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"
```

Дальше в сценариях ниже команды начинаются с `& $Probe` — **блок `cd` + `$Probe` уже должен быть выполнен**, либо каждый сценарий дублирует полный блок целиком для копирования одним фрагментом.

---

## Справочник

### Матрица радио (`config_id`)

Одно значение на сессию (поле `config_id` в `session.json`):

| `config_id` | Описание |
|-------------|----------|
| `internal_bt` | Встроенный адаптер ноутбука |
| `dongle_oem` | USB-свисток из комплекта / «родной» |
| `dongle_3rd_party` | Сторонний USB-адаптер |
| `dongle_high_gain` | USB-адаптер с внешней / усиленной антенной |

В `session.json` также полезно иметь: модель ПК, ОС, заметки по USB-порту свистка, ориентация антенны ноутбука, версия Capsule (probe подставляет сам), при необходимости прошивка гарнитуры.

### Реестр аудита BT (`bt_radio_id`)

**Зачем:** у вас несколько физических вариантов радиоканала (встроенный модуль, разные свистки и антенны). Поле `config_id` в NeiryBleProbe описывает только **четыре логические ячейки** матрицы; стабильный **`bt_radio_id`** связывает прогон с **конкретной строкой железа** в реестре скаута.

- Файл реестра: [`tools/scout/bt-radio-registry.json`](../../tools/scout/bt-radio-registry.json) (схема: [`libs/contracts/scout-bt-radio-registry.schema.json`](../../libs/contracts/scout-bt-radio-registry.schema.json)).
- **Регистрация:** подключите **один** активный BT-адаптер (остальные отключите, чтобы в WMI был один кандидат, либо укажите `-PickIndex`). Из `tools\scout`:
  - `.\scout.ps1 bt-radios` — список кандидатов WMI;
  - `.\scout.ps1 bt-register -BtRadioId BT-DGL-SWAP-STOCK -Label "..."` — сохранить отпечаток PnP в строку реестра;
  - новая конфигурация: тот же `bt-register` с **новым** `-BtRadioId` и обязательным `-Label` (и при необходимости `-HardwareKind`, `-ProbeHint`, `-AntennaNote`).
- **Прогон дальности:** в команду NeiryBleProbe добавьте `--bt-radio-id <тот же id>` и `--config-id`, согласованный с полем `neiry_ble_probe_config_id_hint` в реестре (или переопределите подсказку в реестре после `bt-register`).
- **День аудита площадки:** в `.\scout.ps1 init` можно передать `-BtRadioId ...`, чтобы в `meta.json` / `summary.md` сессии скаута была та же привязка.

### Только USB-свисток (не встроенный Intel)

Capsule **не** выбирает радиомодуль отдельным API: используется стек Windows Bluetooth. NeiryBleProbe с **`--auto-machine-meta`** лишь **логирует**, какой адаптер WMI считает «лучшим» под ваш `--config-id` (поля `radio.*`, `bluetooth_pnp_device_id` в `session.json`).

1. **`--config-id`** для строки **`BT-DGL-REWIRE-DIR`** в реестре — **`dongle_3rd_party`** (см. `neiry_ble_probe_config_id_hint`).
2. После старта probe **проверьте консоль и `session.json`:** в `bluetooth_pnp_device_id` для перепаянного Realtek должен быть **`VID_0BDA`** (и ваш `PID_A729`), а **не** `VID_8087` (встроенный Intel). В консоли также печатается строка `bluetooth_pnp_device_id (session.json) <= ...`.
3. **Жёсткая гарантия**, что линк с повязкой идёт не через встроенный BT: на время прогона в **Диспетчере устройств** отключите **«Intel(R) Wireless Bluetooth(R)»** (или ваш встроенный адаптер), оставьте **только** нужный USB-свисток; после **Q** включите обратно.
4. Оставьте в USB **один** внешний свисток; второй выньте — иначе Capsule/Windows могут выбрать не тот.

### KPI (кратко)

| KPI | Смысл |
|-----|--------|
| **Обрыв** | `Disconnected` от Capsule **или** нет ожидаемого EEG дольше `gap_threshold_ms` (по умолчанию в probe — см. `--gap-ms`). |
| **t_drop_ms** | Время от старта сессии до первого срабатывания `link_lost` / `unsupported_connection` / `stream_gap` (дублируется в `session.json`). |
| **Дальность** | ПК метры не знает: маркеры **M** по ходу или оценка в заметках после прогона. |
| **Стабильность** | Поля в `samples.jsonl`: `eeg_inter_arrival_ms`, события `reconnected`, поле `reconnect_count` в `session.json`. |
| **Качество (прокси)** | `eeg_quality_*`, `artifact_max` в sample — не путать с RSSI. |

### События в логе

- **`stream_gap`** — долго нет потока EEG, при этом Capsule ещё может считать соединение активным.
- **`link_lost`** — переход из **Connected** в разрыв по колбэку SDK.
- После **Q** ложные строки от программного `Disconnect` в хвосте не пишутся (поведение текущего NeiryBleProbe).

В консоли Capsule/SDK могут появляться свои строки (например `[Server] Session is not running`) — это **не** поле в `samples.jsonl`, но по времени часто совпадает с реальным обрывом; сверяйте с `connection_status` / `link_lost` в логе.

### Звуковые сигналы NeiryBleProbe

Разные паттерны, чтобы не путать «край зоны» и «связь уже оборвалась»:

| Сигнал | Событие | Смысл для оператора |
|--------|---------|---------------------|
| Два коротких высоких тона | `stream_gap` | Поток EEG пропал на пороге `--gap-ms`; связь по BLE может ещё числиться активной. Можно зафиксировать место и **продолжить обход** или вернуться — на усмотрение сценария. |
| Три низких тона + текст в консоли | `link_lost` | Разрыв **Connected → Disconnected**. **Прекращайте обход**, возвращайтесь к ПК; дальнейшие «тихие» зоны не дают новых beep по потоку. |
| Три средних тона | `unsupported_connection` | Нестандартное состояние канала (см. Capsule). |
| Очень короткий высокий щелчок | `reconnected` | Повторное подключение после обрыва (счётчик в `session.json`: `reconnect_count`). |

Повторные **`stream_gap`** на одном прогоне возможны: после кратковременного восстановления EEG защёлка сбрасывается — в логе это отдельные события с тем же `t_drop_ms` первого сбоя.

### WMI (`--auto-machine-meta`)

Заполняет с ПК модель ПК, имя BT-адаптера, версию драйвера, заметку USB/шины. Узлы `BTHLEDEVICE\…` (сопряжённые LE-устройства) при выборе радио пропускаются; явные флаги CLI важнее WMI.

### Дополнительные флаги CLI

| Флаг | Назначение |
|------|------------|
| `--serial <S/N>` | Если в списке Capsule несколько устройств. |
| `--rssi-winrt` | RSSI из рекламы WinRT; не обязательно совпадает с активным GATT. |
| `--gap-ms <n>` | Порог «нет EEG» для `stream_gap` (мс). |
| `--sample-ms <n>` | Период записи sample (мс). |
| `--out <путь>` | Корень для `neiry-ble-sessions` (если не хотите зависеть от `cd`). |
| `--interactive-meta` | Допрос с клавиатуры пустых полей метаданных. |
| `--bt-radio-id <SLUG>` | Стабильный id из `tools/scout/bt-radio-registry.json` → поле `bt_radio_id` в `session.json`. |

---

## Сценарии: пошагово и команды целиком

Ниже каждый блок **можно скопировать целиком** в PowerShell (путь к репозиторию при необходимости замените).

### S1. Статика у стола

**Цель:** проверить стабильность потока без смены дистанции (10–20 мин).

**Когда:** первая проверка канала; после смены драйвера/BT; базовая линия перед walk-off.

**Шаги**

1. Ноутбук на столе, гарнитура на вас, рядом с ПК.
2. Откройте PowerShell, вставьте блок **«Команда S1»** ниже, Enter.
3. Дождитесь в консоли строк про устройство и стабильной работы (Capsule **Connected**, в логе идут sample с данными).
4. **Не отходите** от зоны стола 10–20 минут (можно слегка двигаться в кресле).
5. Нажмите **Q** в окне консоли.
6. Сохраните папку сессии из `out\neiry-ble-sessions\<длинный-id>\`.

**Команда S1**

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"

& $Probe `
  --config-id internal_bt `
  --auto-machine-meta `
  --radio-antenna "ноутбук на столе; крышка и положение — как обычно работаете" `
  --operator-notes "S1 статика у стола; дом/офис; ~15–20 мин без отхода"
```

---

### S2. Walk-off по прямой (метры)

**Цель:** сопоставить время и метки расстояния до обрыва или до конца маршрута.

**Когда:** сравнение `config_id` и повторяемость на **одном и том же** маршруте и темпе шага (не менее 3 прогонов для статистики).

**Шаги**

1. Положите ноутбук на **начало** линии отхода (прямая без препятствий по возможности).
2. Выполните **«Команда S2 (минимум)»** или **«Команда S2 + интерактив»**.
3. Дождитесь **Connected**.
4. Идите **по прямой** от ноутбука без возвратов; **каждый метр** нажимайте **M** в консоли (или напарник у ноутбука жмёт **M** по вашему сигналу).
5. При **двойном коротком beep** (`stream_gap`) — зафиксируйте место; при **тройном низком beep** (`link_lost`) — **возвращайтесь к ПК**, новые сигналы по обходу не ожидайте. **Q** — конец сессии.
6. Сохраните папку сессии.

**Команда S2 (минимум)**

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"

& $Probe `
  --config-id internal_bt `
  --auto-machine-meta `
  --radio-antenna "ноутбук на земле/столе в точке старта; направление маршрута — кратко" `
  --operator-notes "S2 walk-off прямая; метр=M; тот же маршрут что и прогон N"
```

**Команда S2 (если не хотите вручную писать антенну)** — подставит пустые поля через вопросы:

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"

& $Probe `
  --config-id internal_bt `
  --auto-machine-meta `
  --interactive-meta `
  --operator-notes "S2 walk-off; интерактив мета"
```

Если устройств несколько, добавьте в любую из команд строку: `--serial ВАШ_СЕРИЙНЫЙ_НОМЕР`

---

### S3. Домашний обход квартиры (разведка)

**Цель:** собрать логи при естественном обходе квартиры; найти типичные «мёртвые зоны» и обрывы. **Не** заменяет строгий walk-off по метрам для матрицы дальности.

**Когда:** разведка перед полевыми тестами; проверка после смены обстановки.

**Шаги**

1. Ноутбук **остаётся на месте** (стол, угол комнаты) — зафиксируйте в `--radio-antenna`.
2. Вставьте **«Команда S3»**, Enter.
3. Дождитесь **Connected** рядом с ноутбуком.
4. Обойдите квартиру **заранее намеченным маршрутом**. Маркеры **M** — по желанию: напарник у ПК (зона = «кухня», «спальня») или без **M**, а маршрут опишите в заметках после прогона в `session.json` / отдельном файле. Если на гарнитуре **мигает индикатор** (типично при потере линка) — сопоставьте с моментом `link_lost` / строками Capsule в консоли.
5. После **тройного низкого beep** (`link_lost`) не ожидайте новых предупреждений у ПК, пока не вернётся в зону связи; завершите сценарий у ПК (**Q**). Сохраните папку сессии.

**Команда S3**

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"

& $Probe `
  --config-id internal_bt `
  --auto-machine-meta `
  --radio-antenna "ноутбук: комната + мебель (где стоит)" `
  --operator-notes "S3 квартира разведка; маршрут: гостиная→кухня→коридор→…; ПК не переносился"
```

---

### S4. То же, но радиоканал — USB-свисток

**Цель:** как S1 / S2 / S3, но ячейка матрицы **dongle_***.

**Шаги**

0. Подключите **USB Bluetooth-адаптер**, дождитесь установки драйвера. Дальше повторите шаги **S1**, **S2** или **S3**, но в команде замените `--config-id` на один из: `dongle_oem`, `dongle_3rd_party`, `dongle_high_gain`. В `operator-notes` укажите модель свистка и порт USB (прямо в ПК / хаб).

**Пример: статика со свистком (аналог S1)**

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"

& $Probe `
  --config-id dongle_oem `
  --auto-machine-meta `
  --radio-antenna "USB свисток; порт: задняя панель / хаб — уточнить" `
  --operator-notes "S4 S1-аналог статика; dongle_oem; модель свистка вручную в заметках при необходимости"
```

**Пример: walk-off со свистком (аналог S2)** — замените только `--config-id` и текст заметок по аналогии с **Команда S2**.

---

### S5. Помехи (повтор сценария)

**Цель:** сравнить с «чистым» прогоном при включённых источниках 2.4 GHz (Wi‑Fi, микроволновка, LED-вентиляторы и т.д.).

**Когда:** после базового S1 или S2 на том же `config_id` и по возможности том же маршруте.

**Шаги**

1. Включите заранее решённые **помехи** (зафиксируйте список в блокноте).
2. Запустите **ту же команду**, что в S1 или S2, но в `--operator-notes` явно добавьте: `S5 помехи: <перечислите что включено>`.
3. Дальше шаги как в S1 или S2.

**Пример (повтор S2 с пометкой помех)**

```powershell
cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform"
$Probe = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-platform\apps\neiry-ble-probe\bin\Release\net8.0-windows10.0.19041.0\NeiryBleProbe.exe"

& $Probe `
  --config-id internal_bt `
  --auto-machine-meta `
  --radio-antenna "как в чистом прогоне S2" `
  --operator-notes "S5 помехи: домашний Wi-Fi 2.4GHz ON; LED лампа ON; повтор walk-off как S2 прогон N+1"
```

---

## Воспроизводимость

- Одна гарнитура при сравнении ячеек матрицы `config_id`.
- Для walk-off — **одинаковый маршрут и темп**, несколько прогонов.
- Фиксируйте время суток; по желанию — Wi‑Fi скан с [скаут-инструментария](../../tools/scout/README.md).

## Обработка результатов

- Сводить `t_drop_ms`, маркеры `distance_mark`, `reconnect_count`.
- Строить по `samples.jsonl` динамику `eeg_inter_arrival_ms` и события.
- Пустые поля = данных нет; не додумывать успех без записи.

## Расширение (опционально)

- Параллельный RSSI через WinRT — см. `--rssi-winrt` и дисклеймер в `session.json`.
- Полевые заметки: `scout.ps1 log -Id NR-03` и т.п.

---

*Updated: 2026-04-25*
