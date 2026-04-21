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
- **Артефакты/качество EEG**: `OnEegArtifactsEvent` — массивы `Artifacts`, `EegQuality` (косвенно о качестве сигнала на уровне обработки, не RF).

**Рекомендация для harness:** логировать интервалы между пакетами EEG (по max/median timestamp в кадре) как `eeg_inter_arrival_ms`; пропуски ожидаемых кадров — как признак деградации или обрыва до события `Disconnected`. Реализация [NeiryBleProbe](../../apps/neiry-ble-probe/README.md) дополнительно подписывается на `OnEegArtifactsEvent` и пишет в periodic sample агрегаты `eeg_quality_min` / `eeg_quality_mean` / `artifact_max` (не путать с RSSI).

## Локатор устройств

- `DeviceLocator`, причина отказа включает `BluetoothDisabled` (см. `CDeviceLocator.h` / `DeviceLocator.cs`).

## Вывод для методологии тестов

1. **Прямой RSSI из Capsule в этой версии API не виден** — дальность и «затухание» оцениваются по **разрыву соединения**, **интервалам EEG**, опционально **EegQuality**, **ошибкам** и **батарее**.
2. Дополнительный RSSI (если понадобится) — только через **Windows Bluetooth stack** (WinRT) параллельным процессом, с оговоркой по сопоставлению с тем же радиоканалом; в монорепо это не обязательно для v1 harness.
3. Версия нативной библиотеки: собрать/положить `CapsuleClient.dll` согласно документации поставщика (в поставке рядом с репо бинарники могут отсутствовать).
