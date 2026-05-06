# Lab: матрица партиций гарнитур (E1 / E2 / E3)

Назначение: проверить, что при любом распределении MAC **4–7** по мостам флот поднимается, рёбра без allowlist **не воруют** чужие рекламы (`ESP32_FLEET_STANDBY`), и по `/health` виден ожидаемый `connected`.

## Предпосылки

- `var/temp/esp32-modules.json` собран (COM): [`scripts/resolve-esp32-modules.ps1`](../../scripts/resolve-esp32-modules.ps1).
- `apps/esp32-bridge` собран: `npm run build`.
- Гарнитуры включены; USB ESP подключены; порт 18888 (или `GATEWAY_FLEET_CONTROL_URL`) свободен.
- MAC гарнитур совпадают с реестром: [`packages/neiry-ble-core/src/devices.ts`](../../packages/neiry-ble-core/src/devices.ts) / сценарии в [`docs/devices/esp32-lab-partition-scenarios/`](../devices/esp32-lab-partition-scenarios/).

## Сценарии

Каталог [`docs/devices/esp32-lab-partition-scenarios/`](../devices/esp32-lab-partition-scenarios/) — файлы `*.partition.json`:

- `byEdgeLabel` — как у [`merge-esp32-target-partition.ps1`](../../scripts/merge-esp32-target-partition.ps1).
- Опционально `_expect` — проверка после прогона: `minConnected`, `maxConnected`, `minPackets` по id `E1`…`E3`.

## Запуск матрицы

Из корня репозитория:

```powershell
pwsh -NoProfile -File .\scripts\lab-fleet-partition-matrix.ps1
```

По умолчанию: сценарии из `docs/devices/esp32-lab-partition-scenarios`, `OrchDurationSec=600`, `HealthWaitSec=120`, `ObserveSec=90`, порт **18888**.

Полезные параметры:

| Параметр | Смысл |
|----------|--------|
| `-ScenarioDir` | Другой каталог с `*.partition.json` |
| `-FleetPort` | Если оркестратор сел на 18889+ |
| `-OrchDurationSec` | Должен быть **больше** `HealthWaitSec + ObserveSec` + запас |
| `-ObserveSec` / `-SkipObserve` | Длительность `fleet-observe` или только быстрый /health |
| `-HealthWaitSec` | Таймаут ожидания `ok` на `/health` |

Артефакты: `var/logs/fleet/matrix-<runId>/` — на сценарий подкаталог, JSONL от `fleet-observe`, итог **`matrix-summary-<runId>.md`**.

Код выхода: **0** — все сценарии с `_expect` прошли; **1** — был fail (merge, health, assert).

## Ручной путь (один сценарий)

1. Скопировать или указать файл партиции и выполнить merge:

   ```powershell
   pwsh -NoProfile -File .\scripts\merge-esp32-target-partition.ps1 `
     -PartitionPath .\docs\devices\esp32-lab-partition-scenarios\02-two-zero-two.partition.json
   ```

2. Запустить оркестратор флота и проверить `http://127.0.0.1:18888/health`.

## Типичные сбои

| Симптом | Что проверить |
|---------|----------------|
| `connected=0` на ребре с MAC в партиции | Бондинг / другой централ держит гарнитуру; перезапуск гарнитуры; см. [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md). |
| Standby-ребро (`targetMacs` пустой) всё равно показывает `connected>0` | Убедиться, что после merge в профиле есть явное `targetMacs: ""` и в процессе моста задан `ESP32_FLEET_STANDBY=1` (оркестратор). |
| Матрица падает на `minConnected` | Ослабить `_expect` или увеличить `-ObserveSec`; первые секунды после коннекта считаются «прогревом». |
| Порт занят | [`stop-services.ps1`](../../scripts/stop-services.ps1) или `POST /shutdown` флоту. |

## Связанные скрипты

- [`scripts/fleet-observe.ps1`](../../scripts/fleet-observe.ps1) — непрерывный опрос `/health`.
- [`scripts/esp32-fleet-flash.ps1`](../../scripts/esp32-fleet-flash.ps1) — прошивка всех ESP из профиля после изменений прошивки.
