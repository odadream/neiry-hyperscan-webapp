# ESP32-C5 BLE Bridge Architecture (Draft v0.1)

## Контекст

Штатный BLE-путь на Windows не дает стабильной работы для требуемого набора гарнитур.  
Нужен отдельный ingestion-контур на базе `ESP32-C5-DevKitC-1` с управляемой логикой сканирования, подключения и повторных попыток.

## Цели

- Стабильный сбор с максимально возможного количества `Neiry HeadBand Pro`.
- Детерминированный reconnect без ручного re-pairing на Windows.
- Явная телеметрия качества канала и здоровья соединений.

## Нецели на первом этапе

- Полная замена существующего `apps/cli` пайплайна.
- Параллельная работа через стандартный Windows BLE и ESP32 для одного и того же MAC.
- Автопрошивка платы из Node-приложения.

## Слои системы

1. `ESP32 Firmware` (BLE central + scheduler + reconnect policy)
2. `apps/esp32-bridge` (Node orchestration + protocol adapter)
3. `apps/gateway` (распространение событий/пакетов клиентам Dashboard/Visualizer)

## Поток данных

1. Node отправляет в ESP32 `scan.start`.
2. ESP32 публикует `scan.result` по найденным гарнитурам.
3. Node отправляет `device.connect`.
4. После `device.connected` Node отправляет `stream.start`.
5. ESP32 публикует `stream.packet` с EEG payload.
6. Node проксирует в Gateway как `esp32.event`.

## Устойчивость

- Экспоненциальный backoff на reconnect в firmware.
- Лимит активных соединений задается через `ESP32_MAX_DEVICES`.
- Heartbeat (`ping`/`pong`) между Node и ESP32.
- Health monitor в Node: `uptime`, `connected`, `silenceMs`, packet counters.

## Наблюдаемость

- Логи в JSON (single-line), совместимые с существующим подходом CLI.
- Отдельные коды ошибок протокола (план v0.2).
- Метрики стабильности:
  - packet loss ratio;
  - mean reconnect time;
  - sessions >= 30 min without drops.

## План этапов

### Этап 1 (сделано в этом коммите)

- Создан отдельный workspace `apps/esp32-bridge`.
- Реализован Node каркас протокола и orchestration.
- Документирован wire-протокол.

### Этап 2

- Реализация прошивки ESP32-C5 (NimBLE central) по документированному контракту.
- Базовый scan/connect/stream цикл на 1-2 гарнитурах.

### Этап 3

- Тюнинг scheduler для 3+ устройств.
- Тест-профили 30/60/120 минут со сбором телеметрии.

### Этап 4

- Интеграция с dashboard controls (per-device commands).
- Автоматический failover на существующий CLI путь.

---

## Связанные планы (масштаб и один ESP)

- **До 12 гаджетов (глобально):** [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md)  
- **Один ESP32 — что закрыть до второго модуля:** [esp32-single-esp-prerequisites.md](esp32-single-esp-prerequisites.md)  
- **Текущие цифры и open issues:** [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md)
