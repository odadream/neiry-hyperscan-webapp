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
# По умолчанию COM4 и SN 821654 (mac c0:33:3e:e4:e5:1c)
npm run esp:auto

# Кастомный порт и несколько гарнитур
pwsh -File .\scripts\esp-auto.ps1 -Port COM7 -TargetMacs "c0:33:3e:e4:e5:1c,fc:e3:27:df:34:61"
```

## Освобождение COM-порта

Перед запуском flash или оркестратора убедись, что `COM4` свободен. Скрипт
аккуратно завершает процессы bridge / orchestrator (без убийства сторонних
программ) и проверяет, что порт открывается.

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777
```

Exit code `0` — порт свободен; `1` — порт держит внешний процесс (IDE,
serial-терминал и т. п.). Полный протокол: `docs/ops/com-port-lock-protocol.md`.

## Очистка runtime-данных

`var/` гитнорится, но локально может разрастаться (десятки run_*-директорий,
скаченные ad-hoc python-скрипты в `var/temp`). Скрипт `clean-runtime.ps1`
аккуратно удаляет старое:

- `var/logs/esp32-bridge/run_*` старше `-KeepDays`
- `var/logs/capsule_logs/*` старше `-KeepDays`
- `var/temp/*` (всегда, кроме `.gitkeep`)
- `var/data/session_*` старше `-KeepDays` (только при `-IncludeData`)

```powershell
# Предпросмотр (по умолчанию KeepDays=7)
pwsh -NoProfile -File .\scripts\clean-runtime.ps1 -DryRun

# Реальная очистка (логи и temp, последние 7 дней сохраняются)
pwsh -NoProfile -File .\scripts\clean-runtime.ps1 -KeepDays 7

# Жёстче: с EEG-сессиями старше 3 дней
pwsh -NoProfile -File .\scripts\clean-runtime.ps1 -KeepDays 3 -IncludeData
```

EEG-сессии (`var/data/session_*`) намеренно защищены и удаляются только при
явном `-IncludeData`.

## Что делает авто-режим

1. `idf build`
2. `idf -p <COM> flash`
3. `idf -p <COM> monitor` (опционально)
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
