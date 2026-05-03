# E1 — несколько ESP32-модулей (multi-bridge + fleet)

**Назначение:** дорожка **E1** из [planned-architecture-master.md](../architecture/planned-architecture-master.md) — N процессов `esp32-bridge`, разные COM/TCP, префиксы LSL через `ESP32_MODULE_ID`, агрегированный **fleet HTTP** для health.

## Предусловия

- По одному **свободному** COM (или TCP-relay) на модуль; перед запуском при необходимости `com-port-guard.ps1` по каждому порту (или `scripts/preflight-edge.ps1` — он сам пройдёт по профилю).
- Сборка моста: `cd apps\esp32-bridge && npm run build` — оркестратор запускает `node dist\index.js` (а не tsx), чтобы изменения подхватывались.
- **Fleet control** слушает **`http://127.0.0.1:18888`** — так же опрашивает `apps/gateway` (`SystemMonitor`). Переопределение: переменная **`GATEWAY_FLEET_CONTROL_URL`** (например `http://127.0.0.1:18889`).
- **Если порт 18888 занят** (часто на Windows из-за резервации в `http.sys` без права на bind): оркестратор автоматически пробует **18889 → 18890 → 18891 → 18892** и печатает предупреждение с подсказкой `GATEWAY_FLEET_CONTROL_URL`. Чтобы постоянно держать `18888`, выдай URL ACL под текущего пользователя:
  ```powershell
  netsh http add urlacl url=http://127.0.0.1:18888/ user=$env:USERNAME
  ```
  Снять резервацию: `netsh http delete urlacl url=http://127.0.0.1:18888/`.

## Профиль модулей

Скопируй пример и поправь COM/relay под стенд:

```powershell
Copy-Item .\docs\ops\examples\esp32-modules-2x.example.json .\var\temp\esp32-modules.json
# отредактируй serial / relayPort / controlPort при коллизиях
```

Поля:

| Поле | Смысл |
|------|--------|
| `id` | `ESP32_MODULE_ID` → префикс LSL `Neiry-<id>-…` |
| `serial` | `COMn` или опущено если только TCP |
| `relayPort` | Если задан и `serial` — COM, оркестратор поднимает `serial-relay.py` и bridge открывает `tcp:127.0.0.1:<relayPort>` |
| `controlPort` | HTTP control bridge (по умолчанию 18777, 18778, …) |
| `maxDevices` | Обычно 3 |
| `gatewayUrl` | WebSocket Gateway (опционально) |

## Запуск оркестратора

```powershell
pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1 -ProfilePath .\var\temp\esp32-modules.json
```

Тест с авто-остановкой:

```powershell
pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1 -ProfilePath .\var\temp\esp32-modules.json -Duration 120
```

Параметры оркестратора:

- **`-FleetPort`** — порт fleet HTTP (по умолчанию **18888**, как в Gateway).
- **`-NoRelay`** — не стартовать Python relay (если bridge уже смотрит в COM напрямую).

Проверка fleet:

```powershell
curl -s http://127.0.0.1:18888/health
```

Автоматический **E1-gate** (fleet + LSL):

```powershell
pwsh -NoProfile -File .\scripts\e1-multi-bridge-gate.ps1 -MinLslStreams 6 -Duration 30
```

Переопределение URL fleet (если нестандартный порт): `$env:GATEWAY_FLEET_CONTROL_URL = 'http://127.0.0.1:18889'`.

## LSL: сколько потоков ждать

Два модуля × до три слота = до **6** потоков `Neiry-m*`. После стабилизации всех линков:

```powershell
cd apps\cli\src\tools\validation
python validate-esp32-lsl.py --duration 30 --min-streams 6 --name-pattern "Neiry-m"
```

Если модулей другое число: `--min-streams` = `3 × число_модулей` (или меньше, если слотов меньше).

## Известные подводные камни

| Симптом | Причина | Что делать |
|---------|---------|------------|
| `Failed to start fleet control server on port 18888 ... existing registration on the machine` | URL ACL в `http.sys` зарезервирован под другого пользователя/SID | Оркестратор сам уйдёт на 18889; либо добавить ACL под себя (см. выше). |
| Реле падает с `SyntaxError: Non-UTF-8 code starting with '\xd4' in file ...\LAB ...` | Старая версия скрипта запускала Python через `Start-Process -ArgumentList`, который ломал путь с пробелом в `LAB Neiry` | Обновлено: запуск идёт через `ProcessStartInfo.ArgumentList`. Перетяни последнюю версию `esp32-multi-bridge-orchestrator.ps1`. |
| `python` не найден из `Start-Process` | В non-interactive shells PATH не содержит `python` | Оркестратор сам делает `Get-Command python.exe`; при неудаче установить Python и/или открыть окно из-под профиля с PATH. |
| `dist\index.js` не найден | Не выполнен `npm run build` после правок моста | См. ошибку оркестратора, она подсказывает команду. |

## См. также

- [e0-edge-gate.md](e0-edge-gate.md) — один модуль × три LSL.
- [e2-edge-observability.md](e2-edge-observability.md) — preflight, наблюдение, критерии E2-gate.
- [esp32-roadmap-12-devices.md](../architecture/esp32-roadmap-12-devices.md) — фаза G1.
- [com-port-lock-protocol.md](com-port-lock-protocol.md)
