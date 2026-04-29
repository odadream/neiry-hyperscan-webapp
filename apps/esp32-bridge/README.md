# @neiry/esp32-bridge

Отдельный сервис для работы `ESP32-C5` как внешнего BLE ingestion-узла для `Neiry HeadBand Pro`.

## Цель

- Уйти от нестабильностей штатного BLE стека на Windows.
- Дать контролируемый транспорт: `ESP32 firmware` ⇄ `Node bridge` ⇄ `Gateway`.
- Масштабировать количество гарнитур через управляемые reconnect/scan стратегии.

## Текущий статус

`v0.1.0` — стартовый каркас:

- JSONL протокол команд/событий по serial.
- Session manager для scan/connect/stream потока.
- Транспорт в Gateway через WebSocket событие `esp32.event`.
- Health monitor для базовой телеметрии.

## Быстрый старт

```bash
cd apps/esp32-bridge
npm install
npm run dev
```

Переменные окружения:

- `ESP32_SERIAL_PATH` (default: `COM5`)
- `ESP32_BAUD_RATE` (default: `921600`)
- `ESP32_GATEWAY_URL` (default: `ws://127.0.0.1:8081`)
- `ESP32_MAX_DEVICES` (default: `3`)
- `ESP32_TARGET_MACS` (CSV MAC-адресов)
- `ESP32_AUTO_MODE=1` для полностью автоматического режима (build/flash/monitor + bridge)
- `ESP32_FIRMWARE_DIR` путь до прошивки ESP-IDF (default: `../esp32-firmware`)
- `ESP32_RUN_IDF_MONITOR=0|1` включить/выключить `idf.py monitor` в auto-mode (по умолчанию `0`, иначе monitor займет COM-порт)
- `ESP32_CONTROL_PORT` локальный control API порт для graceful shutdown (default: `18777`)
- `DEBUG=1` для raw-логов

## Мягкий lifecycle (startup/shutdown)

- На старте bridge ждет `bridge.ready` от прошивки, и только потом отправляет `scan.start`.
- На остановке bridge отправляет мягкий drain-комплект: `stream.stop` + `device.disconnect` по всем подключенным девайсам, затем `scan.stop`.
- После soft-stop закрывается serial, освобождая COM-порт для `idf.py flash`.
- Для прошивки в auto-mode оставляйте `ESP32_RUN_IDF_MONITOR=0`, иначе `idf.py monitor` удерживает порт эксклюзивно.

## Control API (локально)

- `GET /health` -> проверка, что bridge жив
- `POST /shutdown` -> запускает graceful shutdown (soft stop + release serial)

## Управление скриптами

Из корня репозитория:

```powershell
npm run esp:bridge:start
npm run esp:bridge:stop
```

## Контракт с прошивкой

См. `docs/protocols/esp32-c5-bridge-protocol.md`.
