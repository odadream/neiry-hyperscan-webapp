# Neiry Headband Pro BLE Protocol — Phase 4 Complete

## Ретроспектива сессии (2025-04-22)

### Что было достигнуто

1. **Идентификация устройства**: Neiry Headband Pro = BrainBit Headband (SensorFamily=11)
2. **Полная GATT карта**: Все характеристики отмаплены с точными handles
3. **Константы SDK извлечены**: Команды, параметры, амплитуды из neurosdk2-cpp
4. **OrangePi sniffer настроен**: bleak 3.0.1, gatttool, btmon работают
5. **ETW capture работает**: Без admin прав через netsh trace
6. **Nordic DFU сервис найден**: UUID FE59 @ handle 0x0030

### Критические находки

#### GATT Characteristics
| Handle | UUID | Properties | Назначение |
|--------|------|------------|------------|
| 0x0018 | 7e400002 | read, notify | EEG Data + Status |
| 0x001C | 7e400003 | write | Command (declaration) |
| 0x001D | 7e400003 | write | Command (value handle — используется bleak) |
| 0x001F | 7e400004 | notify | PPG/FPG Data |
| 0x0023 | 7e400005 | notify | MEMS Data |
| 0x0027 | 7e400007 | notify | Unknown |
| 0x002B | 7e400008 | notify | Unknown |
| 0x0030 | 8ec90003 | write, indicate | Nordic DFU Buttonless |

#### Команды (из neurosdk2 cmn_type.h)
```c
CommandStartSignal = 0       // Запуск EEG
CommandStopSignal = 1        // Остановка EEG
CommandStartResist = 2       // Запуск сопротивления
CommandStopResist = 3        // Остановка сопротивления
CommandStartMEMS = 4         // Запуск MEMS
CommandStopMEMS = 5          // Остановка MEMS
CommandStartFPG = 22         // Запуск PPG + LED ON
CommandStopFPG = 23          // Остановка PPG + LED OFF
```

#### Параметры
```c
ParameterIrAmplitude = 28    // IR амплитуда (0-7)
ParameterRedAmplitude = 29   // RED амплитуда (0-7)
```
Значения: 0=0%, 1=14%, 2=28%, 3=42%, 4=56%, 5=70%, 6=84%, 7=100%

### Что НЕ работает

Команды `0x16` (StartFPG) отправляются успешно (Write Command, opcode 0x52), но **LED не включается**.

Протестированные форматы (все не работают):
- `[0x16]` — single byte
- `[0x00, 0x16]` — с префиксом типа
- `[0x01, 0x16]` — с длиной
- `[0x16, 0x00, 0x00, 0x00, 0x00]` — с padding
- `[0xAA, 0x16]`, `[0x55, 0x16]` — с magic bytes
- Установка амплитуды перед StartFPG — `[0x1D, 0x07]`, `[0xFF, 0x1D, 0x07]`, `[0x9D, 0x07]`

### Гипотезы почему LED не включается

1. **Неправильный формат команды** — возможно, команда упакована в структуру с заголовком
2. **Требуется bonding/encryption** — устройство может требовать спаривания для выполнения команд
3. **Нужна предварительная инициализация** — возможно, требуется определённая последовательность перед StartFPG
4. **Handle 0x004C теория опровергнута** — handle не существует в GATT таблице

### Следующий шаг (критически важный)

**ETW Capture с работающим SDK на Windows** — единственный надёжный способ получить точный формат команд. Нужно:
1. Включить Bluetooth на Windows
2. Спарить headband с Windows
3. Запустить SDK ctypes тест с Cardio
4. Захватить ETW BTHPORT трафик
5. Извлечь точные байты из ATT Write Command

### Оптимизация методики

**Что делать по-другому:**
1. Сразу делать ETW capture при работе SDK — даёт ground truth
2. Не тратить время на угадывание формата — анализировать capture
3. Использовать файлы для передачи команд на OrangePi вместо сложных строк
4. Проверять Write Request vs Write Command раньше

### Файлы

- `apps/cli/src/tools/opi-sniffer/` — тестовые скрипты для OrangePi
- `apps/cli/src/tools/opi-sniffer/test_headband_commands.py` — основной тест команд
- `apps/cli/src/tools/opi-sniffer/capture_and_test.py` — btmon capture + тест
- `apps/cli/src/tools/opi-sniffer/reboot_device.py` — перезагрузка через Nordic DFU
