import { loadConfig } from './config.js';
import { Logger } from './logger.js';
import type { BridgeEvent } from './protocol.js';
import { AutoRunner } from './services/auto-runner.js';
import { DiagnosticsReporter } from './services/diagnostics-reporter.js';
import { HealthMonitor } from './services/health-monitor.js';
import { HeadbandSessionManager } from './services/headband-session-manager.js';
import { GatewayClient } from './transport/gateway-client.js';
import { SerialTransport } from './transport/serial-transport.js';
import { join } from 'node:path';
import { createServer } from 'node:http';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = new Logger('esp32-bridge');
  const monitor = new HealthMonitor();
  const targetMacs = (process.env.ESP32_TARGET_MACS ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length > 0);

  const manager = new HeadbandSessionManager({
    maxDevices: config.maxDevices,
    targetMacs,
  });
  const reporter = new DiagnosticsReporter(
    join(process.cwd(), '..', '..', 'var', 'logs', 'esp32-bridge', `run_${new Date().toISOString().replace(/[:.]/g, '-')}`),
  );
  await reporter.init();

  const autoRunner = new AutoRunner({
    firmwareDir: join(process.cwd(), config.espFirmwareDir),
    bridgeDir: process.cwd(),
    serialPort: config.serialPath,
    runMonitor: config.runIdfMonitor,
  });
  if (config.autoMode) {
    await autoRunner.flashAndStartMonitor();
  }

  const serial = new SerialTransport(config.serialPath, config.baudRate);
  const gateway = new GatewayClient(config.gatewayUrl);
  gateway.connect();

  serial.on('event', (event) => {
    handleEvent(event, manager, monitor, gateway, serial, logger, reporter).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('event handler failed', { message });
    });
  });

  serial.on('error', (error) => {
    logger.error('serial error', { message: error.message });
  });

  serial.on('rawLine', (line) => {
    logger.debug('rx', { line });
  });

  await serial.open();
  logger.info('Serial connected', {
    serialPath: config.serialPath,
    baudRate: config.baudRate,
    gatewayUrl: config.gatewayUrl,
  });

  await waitForBridgeReady(serial, manager, logger);

  const initialCommands = manager.buildInitialCommands();
  for (const command of initialCommands) {
    await serial.send(command);
  }

  const periodicTimer = setInterval(() => {
    const status = manager.getStatus();
    monitor.report(status.discovered, status.connected);
    const periodic = manager.buildPeriodicCommands();
    for (const command of periodic) {
      void serial.send(command);
    }
  }, config.scanIntervalMs).unref();

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.warn('Stopping bridge');
    clearInterval(periodicTimer);
    controlServer.close();
    await softStopBridge(serial, manager, logger);
    gateway.close();
    autoRunner.stop();
    await serial.close();
    const files = await reporter.finalize();
    logger.info('diagnostics-finalized', files);
    process.exit(0);
  };

  const controlServer = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/shutdown') {
      res.statusCode = 202;
      res.end('accepted');
      void shutdown();
      return;
    }
    if (req.method === 'GET' && req.url === '/health') {
      const status = manager.getStatus();
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, status }));
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  controlServer.listen(config.controlPort, '127.0.0.1', () => {
    logger.info('control-server-listening', { port: config.controlPort });
  });

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

async function waitForBridgeReady(
  serial: SerialTransport,
  manager: HeadbandSessionManager,
  logger: Logger,
): Promise<void> {
  if (manager.isBridgeReady()) return;
  logger.info('awaiting bridge.ready');
  const deadlineMs = Date.now() + 10_000;
  while (!manager.isBridgeReady()) {
    if (Date.now() > deadlineMs) {
      logger.warn('bridge.ready timeout, fallback to ping');
      await serial.send({ id: `${Date.now()}-ping`, type: 'ping' });
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  logger.info('bridge.ready received');
}

async function softStopBridge(
  serial: SerialTransport,
  manager: HeadbandSessionManager,
  logger: Logger,
): Promise<void> {
  const shutdownCommands = manager.buildShutdownCommands();
  if (shutdownCommands.length === 0) return;
  logger.info('soft-stop begin', { commands: shutdownCommands.length });
  for (const command of shutdownCommands) {
    try {
      await serial.send(command);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn('soft-stop command failed', { type: command.type, message });
    }
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 400));
}

async function handleEvent(
  event: BridgeEvent,
  manager: HeadbandSessionManager,
  monitor: HealthMonitor,
  gateway: GatewayClient,
  serial: SerialTransport,
  logger: Logger,
  reporter: DiagnosticsReporter,
): Promise<void> {
  gateway.sendEvent(event);
  await reporter.onEvent(event);
  if (event.type === 'stream.packet') {
    monitor.onPacket();
  }

  const commands = manager.handleEvent(event);
  if (commands.length === 0) return;

  const transportCommands = commands.map((command) => JSON.stringify(command));
  logger.info('commands-generated', {
    count: commands.length,
    commands: transportCommands,
  });
  for (const command of commands) {
    await serial.send(command);
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const logger = new Logger('esp32-bridge');
  logger.error('fatal', { message });
  process.exit(1);
});
