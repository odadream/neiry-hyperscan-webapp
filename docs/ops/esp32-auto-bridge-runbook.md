# ESP32 Auto Bridge Runbook

> **For the complete flash/build/debug protocol, see:** `docs/ops/esp-flash-and-debug-protocol.md`  
> **All agents MUST follow the protocol when flashing or updating firmware.**

## Цель

Полностью автоматический режим: `build -> flash -> monitor -> scan/connect/stream -> self-diagnostics -> auto-recovery`.

## Предусловия

- Установлен ESP-IDF (`idf.py` доступен в shell).
- Плата `ESP32-C5-DevKitC-1` подключена по USB.
- Гарнитура Neiry включена и в зоне стабильного BLE.

## Запуск

```powershell
# По умолчанию COM5 и SN 821654 (mac c0:33:3e:e4:e5:1c)
npm run esp:auto

# Кастомный порт и несколько гарнитур
pwsh -File .\scripts\esp-auto.ps1 -Port COM7 -TargetMacs "c0:33:3e:e4:e5:1c,fc:e3:27:df:34:61"
```

## Что делает авто-режим

1. `idf.py build`
2. `idf.py -p <COM> flash`
3. `idf.py -p <COM> monitor` (опционально)
4. Запускает `apps/esp32-bridge` в auto-mode
5. Оркеструет scan/connect/stream и heartbeat
6. Сохраняет диагностику в `var/logs/esp32-bridge/run_<timestamp>/`

## Диагностические события

- `diag.tick` — периодическое состояние здоровья.
- `diag.alert` — деградация/ошибка.
- `diag.recovery` — попытка или успешный шаг восстановления.

## Критерии PASS

- `device.connected` для целевого MAC в SLA окна.
- Получение `stream.packet` без silence timeout > 4s.
- После induced disconnect система автоматически восстанавливает поток.

## Быстрый triage

1. Нет `bridge.ready`:
   - проверить COM порт и питание платы;
   - открыть monitor и проверить boot/log output.
2. Есть connect, нет stream:
   - проверить GATT discovery и `STARTUP_SEQUENCE_FAILED`.
3. Частые reconnect:
   - снизить RF помехи, приблизить гарнитуру;
   - проверить питание платы и USB кабель.
