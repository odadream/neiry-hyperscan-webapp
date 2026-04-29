# HotSwap Protocol v2

Автоматизированное переключение BLE-гарнитур между Windows (SDK) и OrangePi (CLI) без ручного re-pairing.

## Проблема

- Только ОДИН процесс может держать BLE-соединение с гарнитурой
- Переключение между SDK (Windows) и CLI (OrangePi) требует:
  1. Отключения от текущей системы
  2. Включения Bluetooth на другой системе
  3. Ручного pairing (5-10 минут)

## Решение

JSON-based state machine с SSH-управлением OrangePi + история подключений.

## Архитектура

```
┌─────────────────┐     SSH/paramiko      ┌─────────────────┐
│   Windows PC    │ ◄──────────────────► │  OrangePi Zero3 │
│  (SDK / CLI)    │                      │   (hci1 UART)   │
│                 │                      │                 │
│  hotswap.py     │                      │  bluetoothctl   │
│  HOTSWAP_STATE  │                      │  bleak/gatttool │
│  HOTSWAP_HISTORY│                      │                 │
└─────────────────┘                      └─────────────────┘
         │
         │ JSON state file
         ▼
   ┌─────────────┐
   │ 2 Headbands │
   │ 2 Adapters  │
   └─────────────┘
```

## Команды

```bash
# Инициализация состояния
python hotswap.py init

# Захватить устройство на адаптере
python hotswap.py acquire -d FC:E3:27:DF:34:61 -a orangepi_hci1 -o "cli_test"

# Освободить устройство
python hotswap.py release -d FC:E3:27:DF:34:61 -o "cli_test"

# Быстрое переключение (release + acquire)
python hotswap.py switch -d FC:E3:27:DF:34:61 -a windows_usb -o "sdk_test"

# Принудительный сброс
python hotswap.py reset -d FC:E3:27:DF:34:61

# Статус
python hotswap.py status -v

# История подключений
python hotswap.py history
```

## State File (HOTSWAP_STATE.json)

```json
{
  "version": 2,
  "timestamp": "2026-04-22T12:00:00",
  "devices": {
    "FC:E3:27:DF:34:61": {
      "serial": "822058",
      "name": "Headband Pro",
      "color": "white",
      "status": "connected",
      "adapter": "orangepi_hci1",
      "owner": "cli_test",
      "since": "2026-04-22T12:00:00",
      "paired_adapters": ["orangepi_hci1", "windows_usb"],
      "last_seen": "2026-04-22T12:00:00"
    }
  },
  "adapters": {
    "orangepi_hci1": {
      "type": "UART", "chip": "Spreadtrum",
      "host": "192.168.88.20", "hci": "hci1",
      "platform": "linux",
      "status": "active", "device": "FC:E3:27:DF:34:61",
      "owner": "cli_test"
    }
  }
}
```

## History File (HOTSWAP_HISTORY.jsonl)

```jsonl
{"timestamp":"2026-04-22T11:59:14","event":"acquire","device_mac":"FC:E3:27:DF:34:61","device_serial":"822058","adapter":"orangepi_hci1","owner":"cli_test","details":null}
{"timestamp":"2026-04-22T12:00:11","event":"release","device_mac":"FC:E3:27:DF:34:61","device_serial":"822058","adapter":"orangepi_hci1","owner":"cli_test","details":null}
```

## Что работает

| Функция | Статус |
|---------|--------|
| State machine (JSON) | ✅ |
| История подключений | ✅ |
| SSH к OrangePi | ✅ |
| BLE disconnect на OPI | ✅ |
| BLE scan на OPI | ✅ |
| Mutex (один owner) | ✅ |
| Force acquire | ✅ |
| Quick switch | ✅ |

## Ограничения

| Проблема | Причина |
|----------|---------|
| Windows pairing требует UI | Windows Bluetooth API не позволяет programmatic pairing без elevated privileges |
| OrangePi scan не видит headband | Headband использует random address, виден только когда advertising |
| Re-pairing при смене адаптера | BLE bonding привязано к адаптеру — нужно удалять и создавать заново |

## Дальнейшие улучшения

1. **Windows programmatic pairing** — через Windows.Devices.Bluetooth API (требует UWP/C#)
2. **Headband advertising trigger** — длинное нажатие кнопки для pairing mode
3. **Auto-detect connection loss** — периодический ping устройства
4. **Web UI** — визуальный интерфейс для управления
5. **Integration с CLI** — `npx neiry hotswap switch --device 822058 --target opi`
