# Neiry Headband Pro BLE Protocol — Phase 4 Complete

## Ретроспектива сессии (2025-04-22)

### Что было достигнуто

1. **Идентификация устройства**: Neiry Headband Pro = BrainBit Headband (SensorFamily=11)
2. **Полная GATT карта**: Все характеристики отмаплены с точными handles
3. **Константы SDK извлечены**: Команды, параметры, амплитуды из neurosdk2-cpp
4. **OrangePi sniffer настроен**: bleak 3.0.1, gatttool, btmon работают
5. **ETW capture работает**: Без admin прав через netsh trace
6. **Nordic DFU сервис найден**: UUID FE59 @ handle 0x0030
7. **HotSwap Protocol v2**: Автоматическое переключение устройств между Windows и OrangePi

### Критические находки

#### GATT Characteristics
| Handle | UUID | Properties | Назначение |
|--------|------|------------|------------|
| 0x0018 | 7e400002 | read, notify | EEG Data + Status |
| 0x001C | 7e400003 | write | Command (declaration) |
| 0x001D | 7e400003 | write | Command (value handle — используется bleak) |
| 0x001F | 7e400004 | notify | PPG/FPG Data |
| 0x0023 | 7e400005 | notify | MEMS Data |
| 0x0027 | 7e400007 | notify | Unknown |
| 0x002B | 7e400008 | notify | Unknown |
| 0x0030 | 8ec90003 | write, indicate | Nordic DFU Buttonless |

#### Команды (из neurosdk2 cmn_type.h)
```c
CommandStartSignal = 0       // Запуск EEG
CommandStopSignal = 1        // Остановка EEG
CommandStartResist = 2       // Запуск сопротивления
CommandStopResist = 3        // Остановка сопротивления
CommandStartMEMS = 4         // Запуск MEMS
CommandStopMEMS = 5          // Остановка MEMS
CommandStartFPG = 22         // Запуск PPG + LED ON
CommandStopFPG = 23          // Остановка PPG + LED OFF
```

#### Параметры
```c
ParameterIrAmplitude = 28    // IR амплитуда (0-7)
ParameterRedAmplitude = 29   // RED амплитуда (0-7)
```
Значения: 0=0%, 1=14%, 2=28%, 3=42%, 4=56%, 5=70%, 6=84%, 7=100%

### EEG Data Format (КРИТИЧЕСКАЯ НАХОДКА — 2026-04-23)

**Пакет BLE notify (характеристика 7e400004):**
- Размер: **108 байт**
- Счётчик: 4 байта **little-endian** (сдвиг >> 3)
- Фреймы: 8 фреймов × (1 байт маркер 0x00 + 4 канала × 3 байта)
- Всего сэмплов: **32 на пакет** (8 фреймов × 4 канала)

**⚠️ Endianness:** Устройство 822058 отправляет данные в **little-endian**, несмотря на документацию, которая утверждает big-endian для Headband Pro.

```
[0-3]   Counter (uint32 LE) >> 3
[4]     Marker 0x00
[5-7]   O1 (int24 LE)
[8-10]  T3 (int24 LE)
[11-13] T4 (int24 LE)
[14-16] O2 (int24 LE)
[17-29] Frame 2 (same structure)
...
[97-107] Frame 8 (same structure)
```

**Масштабирование:** `µV = signed24 × (2.4 / 8388607) × (1e6 / 6)`

**Частота:** 250 Hz, ~30 пакетов/сек

### ETW Capture Анализ

**Пакет `0x0B2007004C023C000001` из ETW:**
- HCI ACL Data Packet (handle 0x000B, len 7)
- ATT Write Command (opcode 0x52) на handle 0x004C
- Значение: `3C 00 00 01`

**НО:** Устройство возвращает `Invalid Handle` (0x0E04020B2000) — handle 0x004C **не существует** в GATT таблице!

**SDK игнорирует ошибку** (Write Command не требует ответа), и LED всё равно включается. Это означает:
- **LED активация идёт через ДРУГОЙ механизм**, не через handle 0x004C
- ETW-декодер может ошибаться в интерпретации пакета
- Или handle создаётся динамически после vendor-specific HCI command

### Что работает (подтверждено 2026-04-23)

| Функция | Команда | Результат |
|---------|---------|-----------|
| EEG streaming | `0x01 → 0x02 → settings → 0x03` | ✅ Данные идут (108 байт, 8 фреймов) |
| Stop EEG | `0x02` | ✅ Поток останавливается |
| Resistance | `0x01 → 0x02 → settings → 0x04` | ✅ Режим запускается |

### Что НЕ работает

Команды `0x16` (StartFPG) отправляются успешно, но **LED не включается**.

Протестированные форматы (все не работают):
- `[0x16]` — single byte
- `[0x00, 0x16]` — с префиксом типа
- `[0x01, 0x16]` — с длиной
- `[0x16, 0x00, 0x00, 0x00, 0x00]` — с padding
- `[0xAA, 0x16]`, `[0x55, 0x16]` — с magic bytes
- Установка амплитуды перед StartFPG — `[0x1D, 0x07]`, `[0xFF, 0x1D, 0x07]`, `[0x9D, 0x07]`
- Запись на handle 0x001D, 0x0031 с разными значениями

### Гипотезы почему LED не включается

1. **Неправильный формат команды** — возможно, команда упакована в структуру с заголовком
2. **Требуется bonding/encryption** — устройство может требовать спаривания для выполнения команд
3. **Нужна предварительная инициализация** — возможно, требуется определённая последовательность перед StartFPG
4. **Handle 0x004C теория опровергнута** — handle не существует в GATT таблице
5. **Vendor-specific HCI command** — LED может активироваться через HCI command 0xF0FC020501
6. **ETW decode ошибка** — пакет может быть другого типа, не ATT Write

### HotSwap Protocol v2

Создана система автоматического переключения BLE-гарнитур между Windows (SDK) и OrangePi (CLI):

```bash
python hotswap.py switch -d FC:E3:27:DF:34:61 -a windows_usb -o "sdk_test"
python hotswap.py switch -d FC:E3:27:DF:34:61 -a orangepi_hci1 -o "cli_test"
```

- State machine на JSON
- История подключений (jsonl)
- SSH-управление OrangePi
- Mutex (один owner на устройство)
- Force acquire с автоматическим cleanup

---

## План Phase 5 — LED Activation Ground Truth

### Цель
Найти точный механизм включения LED PPG на Neiry Headband Pro.

### Предпосылки
- ETW capture работает без admin прав
- SDK ctypes тест включает LED при `Cardio → Connect → Start`
- Handle 0x004C не существует в GATT таблице
- Все попытки replay команды через CLI не работают

### Шаг 1: Baseline Captures (Windows)
**Цель:** Получить 3 чистых ETW capture для сравнения.

| Capture | Условия | Ожидаемый LED |
|---------|---------|---------------|
| `baseline_connect_only` | SDK connect, НЕТ Cardio, НЕТ start | OFF |
| `baseline_no_cardio` | SDK connect + start, НЕТ Cardio | OFF |
| `baseline_with_cardio` | SDK Cardio + connect + start | ON |

**Команды:**
```powershell
# Старт захвата
netsh trace start provider=Microsoft-Windows-BTH-BTHPORT capture=yes report=no maxsize=256 tracefile="capture.etl"
# Запустить SDK тест
python apps/cli/src/tools/opi-sniffer/sdk_led_test.py
# Стоп захват
netsh trace stop
# Экспорт
tracerpt capture.etl -o capture.csv -of CSV -y
```

**Анализ:**
```powershell
# Извлечь все HCI ACL пакеты
Select-String -Path capture.csv -Pattern "0x0B20|0x0C20|0x0E04|0xF0FC" | Select-Object -First 50
```

**Критерий успеха:** Найти пакет(ы), которые есть ТОЛЬКО в `with_cardio` и НЕТ в `no_cardio`.

### Шаг 2: Vendor HCI Command Hunt
**Цель:** Проверить, активирует ли LED vendor-specific HCI команда.

**Гипотеза:** Пакет `0xF0FC020501` (или похожий) из обоих capture — это vendor command для LED.

**Метод:**
1. В baseline captures найти ВСЕ vendor HCI commands (opcode 0xFCxx)
2. Сравнить между тремя capture
3. Если vendor command есть только в `with_cardio` — это кандидат

**Тест на OrangePi:**
```python
# apps/cli/src/tools/opi-sniffer/opi_hci_raw.py
# Отправить vendor command через raw HCI socket
# Проверить: загорается ли LED?
```

### Шаг 3: ATT Write Sequence Analysis
**Цель:** Проверить, требуется ли ОПРЕДЕЛЁННАЯ ПОСЛЕДОВАТЕЛЬНОСТЬ записей на handle 0x001D.

**Гипотеза:** SDK отправляет несколько команд в определённом порядке, и LED включается не одной командой, а комбинацией.

**Метод:**
1. В `with_cardio` capture извлечь ВСЕ ATT Write на handle 0x001D в хронологическом порядке
2. Сравнить с `no_cardio` capture
3. Найти разницу в sequence

**Тест на OrangePi:**
```python
# Воспроизвести точную sequence из capture
# Проверить: загорается ли LED?
```

### Шаг 4: Connection Parameters / PHY / MTU
**Цель:** Проверить, активирует ли LED изменение параметров соединения.

**Гипотеза:** LED включается как side-effect от connection parameter update, PHY change или MTU negotiation.

**Метод:**
1. В capture найти HCI commands: `0x2013` (LE Connection Update), `0x2032` (LE Set PHY), `0x2002` (Read Buffer Size)
2. Сравнить timing: происходят ли они ДО или ПОСЛЕ включения LED?

### Шаг 5: Reproduce на OrangePi
**Цель:** Воспроизвести найденный механизм на OrangePi и подтвердить LED activation.

**После успеха:**
- Обновить PROTOCOL_v2.md с точным форматом команды/sequence
- Добавить пример кода в `apps/cli/src/tools/opi-sniffer/`
- Интегрировать в CLI через `webbluetooth`

### Критерий завершения Phase 5
- [ ] LED включается через CLI/OrangePi без SDK
- [ ] Точный механизм задокументирован в PROTOCOL_v2.md
- [ ] Код воспроизведения закоммичен

---

### Оптимизация методики

**Что делать по-другому:**
1. Сразу делать ETW capture при работе SDK — даёт ground truth
2. Не тратить время на угадывание формата — анализировать capture
3. Использовать файлы для передачи команд на OrangePi вместо сложных строк
4. Проверять Write Request vs Write Command раньше
5. Проверять vendor HCI commands, не только ATT

### Файлы

- `apps/cli/src/tools/opi-sniffer/` — тестовые скрипты для OrangePi
- `apps/cli/src/tools/opi-sniffer/test_headband_commands.py` — основной тест команд
- `apps/cli/src/tools/opi-sniffer/capture_and_test.py` — btmon capture + тест
- `apps/cli/src/tools/hotswap/hotswap.py` — HotSwap Protocol v2
- `apps/cli/src/tools/hotswap/HOTSWAP_PROTOCOL.md` — документация HotSwap

---

## Code Location Reference

Protocol constants and parsers are maintained in the shared package:

| File | Path | Purpose |
|------|------|---------|
| `protocol.ts` | `packages/neiry-ble-core/src/` | UUIDs, commands (`COMMANDS`, `SETTINGS_PACKET`, `EEG_PARAMS`) |
| `parser.ts` | `packages/neiry-ble-core/src/` | `parseEEGData()`, `parseImpedanceData()`, `parseBatteryData()` |
| `types.ts` | `packages/neiry-ble-core/src/` | TypeScript interfaces (`EEGPoint`, `DeviceSettings`, etc.) |
| `config.ts` | `packages/neiry-ble-core/src/` | `DEFAULT_CONFIG`, `mergeConfig()` |

CLI-specific usage:
- `apps/cli/src/core/device-manager.ts` — GATT operations using protocol constants
- `apps/cli/src/core/eeg-collector.ts` — Calls `parseEEGData()` from `neiry-ble-core`

---

*Document version: 2026-04-25*
*Protocol package: packages/neiry-ble-core/src/*
