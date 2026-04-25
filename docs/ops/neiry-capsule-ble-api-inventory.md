# Инвентаризация BLE/связи в Capsule C API (v2.0.40)

Источник: дерево SDK вне монорепо, заголовок [`CDevice.h`](file:///D:/YandexDisk/_ODA2/Software/LAB%20Neiry/Capsule%20v2.0.40/CapsuleAPI/Windows/Include/CDevice.h) и обёртка C# [`Device.cs`](file:///D:/YandexDisk/_ODA2/Software/LAB%20Neiry/Capsule%20v2.0.40/CapsuleAPI/Windows/Capsule%20C#/CapsuleClientSharp/Device.cs).

## Состояние соединения

- Перечисление `clCDevice_ConnectionStatus` / `Device.ConnectionStatus`:
  - `Disconnected`
  - `Connected`
  - `UnsupportedConnection`
- Колбэк: `clCDevice_SetOnConnectionStatusChangedEvent` / `OnConnectionStatusChangedEvent`
- Синхронная проверка: `clCDevice_IsConnected` / `IsConnected()`

Подключение: `Connect` / `Disconnect` — неблокирующие, смена состояния через событие.

## Что доступно для качества линка

| Данные | API | Примечание |
|--------|-----|------------|
| RSSI | — | **Не** объявлено в `CDevice.h` |
| L2CAP/GATT параметры | — | **Не** экспонируются |
| Ошибки транспорта | `OnErrorEvent` (строка) | Косвенный сигнал |
| Заряд батареи | `OnBatteryChargeUpdateEvent`, `GetBatteryCharge` | Не эквивалент RSSI, но полезен в длинных сессиях |

## Поток данных (прокси «линк жив»)

- **EEG**: `SetOnEEGDataEvent` / `OnEegDataEvent` — в данных есть `TimestampsMilli` (см. структуру `EegData` в C#).
- **PPG**: `clCCardio_SetOnPPGDataEvent` / `OnPPGDataEvent` — PPG данные, 100 Hz. LED включается при `clCCardio_Create() + start()`.
- **Артефакты/качество EEG**: `OnEegArtifactsEvent` — массивы `Artifacts`, `EegQuality` (косвенно о качестве сигнала на уровне обработки, не RF).

**Рекомендация для harness:** логировать интервалы между пакетами EEG (по max/median timestamp в кадре) как `eeg_inter_arrival_ms`; пропуски ожидаемых кадров — как признак деградации или обрыва до события `Disconnected`. Реализация [NeiryBleProbe](../../apps/neiry-ble-probe/README.md) дополнительно подписывается на `OnEegArtifactsEvent` и пишет в periodic sample агрегаты `eeg_quality_min` / `eeg_quality_mean` / `artifact_max` (не путать с RSSI).

## Локатор устройств

- `DeviceLocator`, причина отказа включает `BluetoothDisabled` (см. `CDeviceLocator.h` / `DeviceLocator.cs`).

## SDK .NET Assembly Issue

**Critical:** `CapsuleClient.dll` is a **.NET assembly**, not a native DLL. `ctypes` approach (`clCGet_Version`) does not work.

**Workarounds:**
- Use `pythonnet` to load .NET assembly from Python
- Use official Capsule GUI for manual operations
- For automation: consider COM interop or C# wrapper

## LED Activation (SDK-only)

| Condition | LED State |
|-----------|-----------|
| `clCCardio_Create()` BEFORE `connect()` + `start()` | ✅ ON |
| `clCCardio_Create()` AFTER `start()` | ❌ OFF |
| No Cardio + `start()` | ❌ OFF |
| Cardio + `connect()` only (no `start()`) | ❌ OFF |

**CLI/webbluetooth status:** LED activation NOT reproducible. All command formats tested fail. ETW capture analysis in progress (Phase 5).

## Вывод для методологии тестов

1. **Прямой RSSI из Capsule в этой версии API не виден** — дальность и «затухание» оцениваются по **разрыву соединения**, **интервалам EEG**, опционально **EegQuality**, **ошибкам** и **батарее**.
2. Дополнительный RSSI (если понадобится) — только через **Windows Bluetooth stack** (WinRT) параллельным процессом, с оговоркой по сопоставлению с тем же радиоканалом; в монорепо это не обязательно для v1 harness.
3. Версия нативной библиотеки: собрать/положить `CapsuleClient.dll` согласно документации поставщика (в поставке рядом с репо бинарники могут отсутствовать).
4. **PPG activation requires SDK** — cannot be done via CLI/webbluetooth at this time.

---

*Updated: 2026-04-25*
