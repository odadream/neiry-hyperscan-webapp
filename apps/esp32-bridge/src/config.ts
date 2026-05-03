export interface BridgeConfig {
  serialPath: string;
  baudRate: number;
  gatewayUrl: string;
  scanIntervalMs: number;
  scanWindowMs: number;
  maxDevices: number;
  autoMode: boolean;
  espFirmwareDir: string;
  runIdfMonitor: boolean;
  controlPort: number;
  moduleId: string;
}

export function loadConfig(): BridgeConfig {
  const serialPath = process.env.ESP32_SERIAL_PATH ?? 'COM4';
  const baudRate = Number(process.env.ESP32_BAUD_RATE ?? 921600);
  const gatewayUrlEnv = process.env.ESP32_GATEWAY_URL ?? 'ws://127.0.0.1:8081';
  const gatewayUrl = gatewayUrlEnv === '' || gatewayUrlEnv === 'none' ? '' : gatewayUrlEnv;
  const scanIntervalMs = Number(process.env.ESP32_SCAN_INTERVAL_MS ?? 10_000);
  const scanWindowMs = Number(process.env.ESP32_SCAN_WINDOW_MS ?? 6_000);
  const maxDevices = Number(process.env.ESP32_MAX_DEVICES ?? 3);
  const autoMode = process.env.ESP32_AUTO_MODE === '1';
  const espFirmwareDir = process.env.ESP32_FIRMWARE_DIR ?? '../esp32-firmware';
  const runIdfMonitor = process.env.ESP32_RUN_IDF_MONITOR === '1';
  const controlPort = Number(process.env.ESP32_CONTROL_PORT ?? 18777);
  const moduleId = (process.env.ESP32_MODULE_ID ?? 'm1').trim();

  return {
    serialPath,
    baudRate,
    gatewayUrl,
    scanIntervalMs,
    scanWindowMs,
    maxDevices,
    autoMode,
    espFirmwareDir,
    runIdfMonitor,
    controlPort,
    moduleId,
  };
}
