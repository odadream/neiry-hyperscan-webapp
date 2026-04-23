# Neiry Hyperscan WebApp

Веб-приложение для работы с нейроинтерфейсами Neiry (Hyperscan) через Bluetooth.

## Возможности

- Подключение к устройствам Neiry Headband через Web Bluetooth API
- Визуализация EEG-данных в реальном времени
- Запись и экспорт сессий
- Тестирование максимального количества одновременных подключений

## Технологии

- React 19 + TypeScript
- Vite 7
- Tailwind CSS v3
- shadcn/ui компоненты
- Web Bluetooth API

## Установка

```bash
npm install
```

## Запуск

```bash
npm run dev
```

## Сборка

```bash
npm run build
```

## Документация

- [Device Profile — Neiry Headband Pro](docs/device-profile-headband-pro.md) — Полные технические характеристики устройства

## Структура проекта

```
apps/
  cli/            Node.js CLI для BLE подключения и EEG streaming
    src/
      tools/hotswap/  HotSwap менеджер для мульти-устройств
docs/
  device-profile-headband-pro.md  Профиль устройства
  headband_page*.png              Страницы инструкции (из PDF)
logs/           Логи подключений и EEG данных
```
