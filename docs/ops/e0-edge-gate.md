# E0 edge gate (1 ESP × 3 headbands)

**Назначение:** воспроизводимая проверка дорожки **E0** из [planned-architecture-master.md](../architecture/planned-architecture-master.md) — измеримая часть критериев выхода [esp32-single-esp-prerequisites.md](../architecture/esp32-single-esp-prerequisites.md) §5 (LSL: ~250 Hz, 4 канала, N потоков).

**Что скрипт делает:** опционально освобождает COM (`com-port-guard`), затем запускает `validate-esp32-lsl.py` с `--min-streams` (по умолчанию 3).

**Что скрипт не делает:** не поднимает bridge, не прошивает ESP, не подключает BLE. Перед запуском должны идти потоки LSL от уже работающего `esp32-bridge` + ESP + трёх гарнитур в стриме.

## Быстрый запуск

Из корня репозитория:

```powershell
pwsh -NoProfile -File .\scripts\e0-edge-gate.ps1 -Port COM4 -Duration 30 -MinStreams 3
```

Без проверки COM (если порт уже свободен):

```powershell
pwsh -NoProfile -File .\scripts\e0-edge-gate.ps1 -SkipComGuard -Duration 60 -MinStreams 3
```

Только один модуль в имени LSL (пример multi-ESP):

```powershell
pwsh -NoProfile -File .\scripts\e0-edge-gate.ps1 -NamePattern "Neiry-m1-" -MinStreams 3
```

Прямой вызов Python (тот же смысл):

```powershell
cd apps\cli\src\tools\validation
python validate-esp32-lsl.py --duration 30 --min-streams 3
```

## Интерпретация

- **Exit 0:** все разрешённые потоки прошли rate/channel проверки; число потоков ≥ `--min-streams`.
- **Exit 1:** нет потоков, мало потоков, или rate/channels/амплитуды вне допуска.
- **Gaps:** по умолчанию только предупреждение; жёсткий лимит — `validate-esp32-lsl.py --max-gaps N` (и в обёртке `-MaxGaps N` в `e0-edge-gate.ps1`).
- **Амплитуда по каналам:** по умолчанию только `WARN` (тихий канал не валит E0). Старый строгий режим: `validate-esp32-lsl.py --strict-amplitude` или `e0-edge-gate.ps1 -StrictAmplitude`.

Полный чеклист P0–P5 и качественные критерии (блокировки прошивки, serial) остаются в [esp32-single-esp-prerequisites.md](../architecture/esp32-single-esp-prerequisites.md).

## См. также

- [e1-multi-bridge.md](e1-multi-bridge.md) — несколько модулей ESP + fleet.
- [com-port-lock-protocol.md](com-port-lock-protocol.md)
- [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md)
