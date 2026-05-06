import { loadConfig } from './config.js';
import { loadEdgeRegistry, lookupEdge, type EdgeRegistry } from './edge-registry.js';
import { Logger } from './logger.js';
import type { BridgeEvent, BridgeCommand, BridgeReadyPayload } from './protocol.js';
import { createCommandId } from './utils/ids.js';
import { AutoRunner } from './services/auto-runner.js';
import { DiagnosticsReporter } from './services/diagnostics-reporter.js';
import { HealthMonitor } from './services/health-monitor.js';
import { HeadbandSessionManager } from './services/headband-session-manager.js';
import { LSLExporter } from './services/lsl-exporter.js';
import { GatewayClient } from './transport/gateway-client.js';
import { SerialTransport } from './transport/serial-transport.js';
import { join } from 'node:path';
import { createServer } from 'node:http';

const EEG_CHANNELS = ['O1', 'T3', 'T4', 'O2'];
const EEG_SAMPLE_RATE = 250;

// Scaling factor to match SDK Capsule output.
// The theoretical formula (2.4/16)*1e6/8388607 = 0.01788 µV/count produces
// amplitudes ~7000× larger than SDK get_raw_value(). Empirical factor
// from multi-device validation: ~2.5e-6 per raw count (close to SDK units).
// TODO: clarify exact SDK unit with Neiry documentation.
const UV_SCALE = 2.53e-6;

/** Latest identity reported by firmware via `bridge.ready` (refreshed on each ready event). */
interface EdgeIdentity {
  efuseMac: string | null;
  bleMac: string | null;
  registryLabel: string | null;
  mismatch: boolean;
  firmwareVersion: string | null;
}
const edgeIdentity: EdgeIdentity = {
  efuseMac: null,
  bleMac: null,
  registryLabel: null,
  mismatch: false,
  firmwareVersion: null,
};

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = new Logger('esp32-bridge');
  const monitor = new HealthMonitor();
  const edgeRegistry = await loadEdgeRegistry();
  if (edgeRegistry) {
    logger.info('edge-registry-loaded', {
      path: edgeRegistry.sourcePath,
      entries: edgeRegistry.entries.length,
    });
  } else {
    logger.warn('edge-registry-missing', {
      hint: 'docs/devices/esp32-edge-registry.json not found; ESP32_MODULE_ID will be trusted as-is.',
    });
  }
  const targetMacs = (process.env.ESP32_TARGET_MACS ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length > 0);
  const fleetStandby = process.env.ESP32_FLEET_STANDBY === '1';

  const manager = new HeadbandSessionManager({
    maxDevices: config.maxDevices,
    targetMacs,
    fleetStandby,
  });
  const reporter = new DiagnosticsReporter(
    join(process.cwd(), '..', '..', 'var', 'logs', 'esp32-bridge', config.moduleId, `run_${new Date().toISOString().replace(/[:.]/g, '-')}`),
  );
  await reporter.init();

  const lslExporter = new LSLExporter();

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
  const gateway = config.gatewayUrl ? new GatewayClient(config.gatewayUrl, config.moduleId) : null;
  gateway?.connect();

  serial.on('event', (event) => {
    handleEvent(
      event,
      manager,
      monitor,
      gateway,
      serial,
      logger,
      reporter,
      lslExporter,
      config.moduleId,
      edgeRegistry,
    ).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('event handler failed', { message });
    });
  });

  let shuttingDown = false;
  let periodicTimer: ReturnType<typeof setInterval> | null = null;
  let timeoutCheckTimer: ReturnType<typeof setInterval> | null = null;
  let controlServer: ReturnType<typeof createServer> | null = null;

  serial.on('error', (error) => {
    logger.error('serial error', { message: error.message });
    void shutdown();
  });

  serial.on('rawLine', (line) => {
    logger.debug('rx', { line });
  });

  await serial.open();
  logger.info('Serial connected', {
    serialPath: config.serialPath,
    baudRate: config.baudRate,
    gatewayUrl: config.gatewayUrl || '(disabled)',
  });

  await waitForBridgeReady(serial, manager, logger);
  await serial.send({ id: createCommandId(), type: 'config.binary', payload: { enabled: true } });
  logger.info('Binary stream mode enabled');

  const initialCommands = manager.buildInitialCommands();
  for (const command of initialCommands) {
    manager.trackCommand(command);
    await serial.send(command);
  }

  periodicTimer = setInterval(() => {
    const status = manager.getStatus();
    monitor.report(status.discovered, status.connected);
    const periodic = manager.buildPeriodicCommands();
    for (const command of periodic) {
      manager.trackCommand(command);
      serial.send(command).catch(() => {});
    }
  }, config.scanIntervalMs).unref();

  timeoutCheckTimer = setInterval(() => {
    const timeouts = manager.checkTimeouts();
    for (const command of timeouts) {
      manager.trackCommand(command);
      serial.send(command).catch(() => {});
    }
  }, 1_000).unref();

  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.warn('Stopping bridge');
    if (periodicTimer) clearInterval(periodicTimer);
    if (timeoutCheckTimer) clearInterval(timeoutCheckTimer);
    controlServer?.close();
    await softStopBridge(serial, manager, logger);
    gateway?.close();
    autoRunner.stop();
    lslExporter.destroyAll();
    await serial.close();
    const result = await reporter.finalize();
    logger.info('diagnostics-finalized', {
      jsonl: result.jsonl,
      markdown: result.markdown,
      pass: result.pass,
    });
    process.exit(0);
  }

  controlServer = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/shutdown') {
      res.statusCode = 202;
      res.end('accepted');
      void shutdown();
      return;
    }
    if (req.method === 'GET' && req.url === '/health') {
      const status = manager.getStatus();
      const health = monitor.getStats();
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          ok: true,
          moduleId: config.moduleId,
          edge: {
            efuseMac: edgeIdentity.efuseMac,
            bleMac: edgeIdentity.bleMac,
            registryLabel: edgeIdentity.registryLabel,
            mismatch: edgeIdentity.mismatch,
          },
          firmware: {
            version: edgeIdentity.firmwareVersion,
            bridgeReady: manager.isBridgeReady(),
          },
          gateway: gateway?.getStatus() ?? { url: '(disabled)', state: 'closed' },
          status: { ...status, ...health },
        }),
      );
      return;
    }
    if (req.method === 'POST' && req.url === '/reboot') {
      // G-D D-3: hard-reset the ESP32 by pulsing DTR. Caller can override
      // pulse width via JSON body { "pulseMs": <number> }; default 50 ms.
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        let pulseMs = 50;
        try {
          if (body) {
            const parsed = JSON.parse(body) as { pulseMs?: unknown };
            if (typeof parsed.pulseMs === 'number' && parsed.pulseMs >= 20) {
              pulseMs = Math.min(2000, Math.floor(parsed.pulseMs));
            }
          }
        } catch {
          /* ignore malformed body, use default */
        }
        serial
          .pulseDtr(pulseMs)
          .then(() => {
            logger.info('reboot-pulse', { moduleId: config.moduleId, pulseMs });
            res.statusCode = 202;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: true, moduleId: config.moduleId, pulseMs }));
          })
          .catch((err: Error) => {
            logger.warn('reboot-pulse-failed', { message: err.message });
            res.statusCode = 500;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: err.message }));
          });
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/command') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const cmd = JSON.parse(body) as BridgeCommand;
          if (cmd.type === 'device.disconnect' && cmd.deviceMac) {
            const auto = cmd.payload?.autoReconnect;
            if (auto !== true) {
              manager.suppressReconnect(cmd.deviceMac);
            }
            const stopCmd: BridgeCommand = {
              id: createCommandId(),
              type: 'stream.stop',
              deviceMac: cmd.deviceMac,
            };
            await serial.send(stopCmd);
          }
          if (cmd.type === 'device.connect' && cmd.deviceMac) {
            manager.allowReconnect(cmd.deviceMac);
          }
          await serial.send(cmd);
          res.statusCode = 202;
          res.end('accepted');
        } catch (err) {
          res.statusCode = 400;
          res.end('invalid command');
        }
      });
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
  gateway: GatewayClient | null,
  serial: SerialTransport,
  logger: Logger,
  reporter: DiagnosticsReporter,
  lslExporter: LSLExporter,
  moduleId: string,
  edgeRegistry: EdgeRegistry | null,
): Promise<void> {
  gateway?.sendEvent(event);
  await reporter.onEvent(event);
  if (event.type === 'bridge.ready') {
    const payload = (event.payload ?? {}) as BridgeReadyPayload;
    edgeIdentity.efuseMac = payload.efuseMac?.toLowerCase() || null;
    edgeIdentity.bleMac = payload.bleMac?.toLowerCase() || null;
    const rawVer = typeof payload.fwVersion === 'string' ? payload.fwVersion.trim() : '';
    edgeIdentity.firmwareVersion = rawVer.length > 0 ? rawVer : null;
    edgeIdentity.registryLabel = null;
    edgeIdentity.mismatch = false;
    if (edgeRegistry && (edgeIdentity.efuseMac || edgeIdentity.bleMac)) {
      const entry =
        lookupEdge(edgeRegistry, edgeIdentity.efuseMac ?? undefined) ??
        lookupEdge(edgeRegistry, edgeIdentity.bleMac ?? undefined);
      if (entry) {
        edgeIdentity.registryLabel = entry.label;
        if (entry.label !== moduleId) {
          edgeIdentity.mismatch = true;
          logger.warn('edge-registry-mismatch', {
            moduleId,
            registryLabel: entry.label,
            efuseMac: edgeIdentity.efuseMac,
            bleMac: edgeIdentity.bleMac,
            hint: 'USB cable likely swapped; rerun resolve-esp32-modules.ps1 or correct ESP32_MODULE_ID.',
          });
        } else {
          logger.info('edge-registry-match', {
            moduleId,
            efuseMac: edgeIdentity.efuseMac,
            bleMac: edgeIdentity.bleMac,
          });
        }
      } else {
        logger.warn('edge-registry-unknown-mac', {
          moduleId,
          efuseMac: edgeIdentity.efuseMac,
          bleMac: edgeIdentity.bleMac,
          hint: 'Add this MAC to docs/devices/esp32-edge-registry.json.',
        });
      }
    }
    logger.info('Bridge ready', {
      efuseMac: edgeIdentity.efuseMac,
      bleMac: edgeIdentity.bleMac,
      registryLabel: edgeIdentity.registryLabel,
    });
    await serial.send({ id: createCommandId(), type: 'config.binary', payload: { enabled: true } });
    logger.info('Binary stream mode enabled');
  }
  if (event.type === 'stream.packet') {
    monitor.onPacket();
    const payload = event.payload;
    if (payload && Array.isArray(payload.frames)) {
      const deviceMac = event.deviceMac ?? 'unknown';
      const baseSeq = typeof payload.sequence === 'number' ? payload.sequence : 0;
      const frames = payload.frames as number[][];
      // Skip stale packets from previous session (all frames saturated at 8388607)
      const isStale = frames.length > 0 && frames.every((f) => Array.isArray(f) && f.length >= 4 && f.every((v) => v === 8388607));
      if (isStale) {
        logger.debug('Stale packet skipped', { sequence: baseSeq });
        return;
      }
      const batch: Record<string, number>[] = [];
      for (let i = 0; i < frames.length; i++) {
        const frame = frames[i];
        if (!Array.isArray(frame) || frame.length < 4) continue;
        batch.push({
          [EEG_CHANNELS[0]]: frame[0] * UV_SCALE,
          [EEG_CHANNELS[1]]: frame[1] * UV_SCALE,
          [EEG_CHANNELS[2]]: frame[2] * UV_SCALE,
          [EEG_CHANNELS[3]]: frame[3] * UV_SCALE,
        });
      }
      if (batch.length > 0) {
        lslExporter.pushBatch(deviceMac, batch);
      }
    }
  }

  if (event.type === 'device.connected' && event.deviceMac) {
    const mac = event.deviceMac;
    logger.info('Creating LSL outlet for device', { mac });
    await lslExporter.createOutlet({
      deviceId: mac,
      deviceName: `Neiry-${moduleId}-${mac.slice(-5).replace(/:/g, '')}`,
      channels: EEG_CHANNELS,
      sampleRate: EEG_SAMPLE_RATE,
    });
  }

  if (event.type === 'device.disconnected' && event.deviceMac) {
    lslExporter.destroyOutlet(event.deviceMac);
  }

  if (event.type === 'diag.state') {
    const state = event.payload?.state ?? 'unknown';
    const reason = event.payload?.reason ?? '';
    logger.info('esp-state-change', { state, reason });
  }

  if (event.type === 'diag.led.sys') {
    const sysState =
      typeof event.payload?.sysState === 'string' ? event.payload.sysState : 'unknown';
    const connected = typeof event.payload?.connected === 'number' ? event.payload.connected : -1;
    const streaming =
      typeof event.payload?.streaming === 'number' ? event.payload.streaming : -1;
    const scanningRaw = event.payload?.scanning;
    const scanning = typeof scanningRaw === 'boolean' ? scanningRaw : undefined;
    logger.info('esp-led-sys', { sysState, connected, streaming, scanning });
  }

  const commands = manager.handleEvent(event);
  if (commands.length === 0) return;

  const transportCommands = commands.map((command) => JSON.stringify(command));
  logger.info('commands-generated', {
    count: commands.length,
    commands: transportCommands,
  });
  for (const command of commands) {
    manager.trackCommand(command);
    await serial.send(command);
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const logger = new Logger('esp32-bridge');
  logger.error('fatal', { message });
  process.exit(1);
});
