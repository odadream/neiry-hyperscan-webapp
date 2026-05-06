# Минимальный набор команд для работы с системой

Полный операторский план (пошаговый запуск, cold start, лаунчер): [`lab-pipeline-runbook.md`](lab-pipeline-runbook.md).

Краткая шпаргалка: запуск, остановка, BLE, статус. **Освобождение COM** для ESP32 — отдельный PowerShell-скрипт (не флаг CLI).

## Запуск сбора (BLE + LSL)

Из каталога `apps/cli`:

```bash
cd apps/cli
npx tsx src/core/index.ts --auto --max-devices 12 --duration 3600
```

- **`--auto`** — скан и автоподключение подходящих гарнитур.
- **`--max-devices`** — сколько устройств одновременно.
- **`--duration`** — длительность в секундах; для длинной сессии задайте большое значение или остановите процесс вручную (Ctrl+C).

Часто удобнее поднять стек целиком (Gateway + Dashboard + CLI, опционально DSP):

```powershell
pwsh -NoProfile -File .\scripts\start-services.ps1
```

Остановка сервисов:

```powershell
pwsh -NoProfile -File .\scripts\stop-services.ps1
```

## Остановка CLI

- **Штатно**: в окне процесса CLI — **Ctrl+C** (корректный shutdown, если выполнение дошло до основного цикла).
- **Если процесс завис или не отпускает BLE**:

```bash
cd apps/cli
npx tsx src/core/index.ts --kill-stale
```

## Освобождение гарнитур (BLE)

Отпустить устройства (GO_IDLE, disconnect), не обязательно убивая процесс:

```bash
cd apps/cli
npx tsx src/core/index.ts --release
```

## Статус

Показать, запущен ли CLI и связанные процессы:

```bash
cd apps/cli
npx tsx src/core/index.ts --status
```

## Освобождение COM (ESP32)

Не входит в CLI; см. [`com-port-lock-protocol.md`](com-port-lock-protocol.md).

```powershell
# один COM (как раньше)
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777

# несколько COM + shutdown каждого моста (после resolve-esp32-modules — проще так)
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -UseProfile

# или явный список
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -ComPorts COM4,COM5,COM8 -ControlPorts 18777,18778,18779
```

Код `0` — все указанные локальные `COM*` свободны; `1` — хотя бы один занят (или нет профиля при `-UseProfile`).

## Дополнительно (не минимум, но полезно)

| Задача | Команда |
|--------|---------|
| Диагностика окружения | `cd apps/cli && npx tsx src/core/index.ts --diagnose` |
| Статический аудит (без поднятия стека) | `pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly` |

Полный список флагов см. в `apps/cli/src/core/index.ts` (блок `HELP` в начале файла).

## Сводка

| Нужно               | Команда / скрипт                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Запуск сбора        | `npx tsx src/core/index.ts --auto --max-devices <n> --duration <сек>`                          |
| Запуск всего стека  | `.\scripts\start-services.ps1`                                                                 |
| Остановка стека     | `.\scripts\stop-services.ps1`                                                                  |
| Зависший BLE / CLI  | `--kill-stale`                                                                                 |
| Отпустить гарнитуры | `--release`                                                                                    |
| Проверить CLI       | `--status`                                                                                     |
| COM / ESP32 (флот)  | `.\scripts\com-port-guard.ps1 -UseProfile` или `-ComPorts …` (см. `com-port-lock-protocol.md`) |
