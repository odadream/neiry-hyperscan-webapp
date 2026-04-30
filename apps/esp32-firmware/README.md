# neiry_esp32_ble_bridge (ESP-IDF)

Прошивка для `ESP32-C5-DevKitC-1` как BLE ingestion bridge.

## Текущий статус

`v0.3`:

- USB Serial JSONL протокол (`Node bridge` <-> `ESP32`).
- Реальные `scan/connect` через NimBLE GAP.
- GATT discovery для Neiry UUID (`service/write/notify`) + включение notifications.
- Startup sequence (`0x01 -> 0x02 -> settings -> 0x03`) перед стримом.
- `stream.packet` из notify payload + диагностические события `diag.tick/diag.alert/diag.recovery`.
- LED state-индикация на встроенном RGB (GPIO27):
  - синий: прошивка загружена, ожидание
  - желтый мигает: поиск гарнитуры
  - голубой мигает: гарнитура обнаружена
  - зеленый: гарнитура подключена
  - зеленый пульс: запущен стриминг
  - красный мигает: ошибка
- Профиль яркости сниженный (night-lab safe), подробная карта:
  `docs/ops/esp32-led-indication.md`
- Расширенная отладка: события `diag.state` и `diag.command`.

## Сборка и прошивка

```bash
cd apps/esp32-firmware
. .\..\..\scripts\esp-idf-env.ps1
idf set-target esp32c5
idf build
idf -p COM4 flash
```

## Протокол

Контракт описан в `docs/protocols/esp32-c5-bridge-protocol.md`.

## Ближайшие задачи

1. Точная валидация парсинга EEG пакета против `neiry-ble-core` parser.
2. Уточнить обработку random/private BLE addresses для всех партий гарнитур.
3. Добавить интеграционный hardware-in-loop тест на 30/60/120 минут.
