#!/usr/bin/env node
// Neiry CLI — console application for multi-device EEG collection

import { Bluetooth, BluetoothDevice } from 'webbluetooth';
import { Logger, resetLogger } from './logger.js';
import { DeviceManager } from './device-manager.js';
import { ConnectionOrchestrator } from './connection-orchestrator.js';
import { EEGCollector } from './eeg-collector.js';
import { ConnectionWatchdog } from './connection-watchdog.js';
import { AdapterMonitor } from './adapter-monitor.js';
import { runDiagnostics, profileDevice, calculateDeviceHealthScore, KNOWN_DEVICE_PROFILES } from './diagnostics.js';
import { DeviceProfiler } from './device-profiler.js';
import { ConnectionHistory } from './connection-history.js';
import { mergeConfig, type AppConfig } from './config.js';
import { mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import { batterySender } from './osc-battery.js';
import { processManager } from './process-manager.js';

import { DEVICE_SERIALS } from 'neiry-ble-core';

const HELP = `
Neiry CLI — Multi-device EEG collector

Usage:
  npx tsx cli/src/index.ts [options]

Options:
  --auto                    Auto-discover and connect all devices
  --max-devices <n>         Max devices to connect (default: 4)
  --duration <seconds>      Collection duration in seconds (default: 60)
  --scan-time <seconds>     Scan duration (default: 15)
  --output <dir>            Output directory for data
  --diagnose                Run system diagnostics only
  --diagnose-device         Profile device with SDK cross-reference & health score
  --test-single             Test connect → validate → stream → stop one device
  --ble-scan                Scan and show advertised BLE services
  --rssi-monitor            Live RSSI (+ optional GATT battery poll) via Noble; see --rssi-*
  --sdk-compare             Compare BLE scan against SDK-validated profiles
  --history                 Show connection history for all devices
  --history-device <id>     Show history for specific device
  --release                 Gracefully release all connected devices (GO_IDLE + disconnect)
  --status                  Show status of running CLI processes
  --kill-stale              Kill stale CLI processes and release BLE
  --verbose                 Enable debug logging
  --help                    Show this help

  --rssi-name-prefix <s>   Advertisement localName prefix (repeatable; default Headband)
  --rssi-battery-interval <sec>  Battery GATT poll period; 0 = RSSI only (default 30)
  --rssi-refresh-ms <n>    TUI refresh (default 250)

Examples:
  npx tsx cli/src/index.ts --auto --max-devices 3 --duration 300
  npx tsx cli/src/index.ts --diagnose --verbose
  npx tsx cli/src/index.ts --diagnose-device --scan-time 30
  npx tsx cli/src/index.ts --test-single
  npx tsx cli/src/index.ts --status
  npx tsx cli/src/index.ts --kill-stale
  npx tsx cli/src/index.ts --rssi-monitor
  npx tsx cli/src/index.ts --rssi-monitor --rssi-battery-interval 0
`;

function parseArgs(): { command: string; config: Partial<AppConfig>; duration: number; verbose: boolean; historyDeviceId?: string } {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    process.exit(0);
  }

  const config: Partial<AppConfig> = {};
  let duration = 60;
  let verbose = false;
  let command = 'help';

  if (args.includes('--auto')) command = 'auto';
  if (args.includes('--diagnose')) command = 'diagnose';
  if (args.includes('--diagnose-device')) command = 'diagnose-device';
  if (args.includes('--test-single')) command = 'test-single';
  if (args.includes('--ble-scan')) command = 'ble-scan';
  if (args.includes('--rssi-monitor')) command = 'rssi-monitor';
  if (args.includes('--sdk-compare')) command = 'sdk-compare';
  if (args.includes('--history')) command = 'history';
  if (args.includes('--history-device')) command = 'history-device';
  if (args.includes('--release')) command = 'release';
  if (args.includes('--status')) command = 'status';
  if (args.includes('--kill-stale')) command = 'kill-stale';

  let historyDeviceId: string | undefined;
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--max-devices':
        config.maxDevices = parseInt(args[++i], 10);
        break;
      case '--duration':
        duration = parseInt(args[++i], 10);
        break;
      case '--scan-time':
        config.scanTime = parseInt(args[++i], 10);
        break;
      case '--output':
        config.outputDir = args[++i];
        break;
      case '--history-device':
        historyDeviceId = args[++i];
        break;
      case '--verbose':
        verbose = true;
        config.logLevel = 'debug';
        break;
    }
  }

  return { command, config, duration, verbose, historyDeviceId };
}

async function main() {
  const { command, config: userConfig, duration, verbose, historyDeviceId } = parseArgs();

  if (command === 'help') {
    console.log(HELP);
    process.exit(0);
  }

  if (command === 'rssi-monitor') {
    const { runBleRssiMonitor, parseBleRssiMonitorArgv } = await import(
      '../tools/development/ble-rssi-monitor.js'
    );
    const { options } = parseBleRssiMonitorArgv(process.argv.slice(2));
    console.error(
      'Tip: stop other BLE-heavy processes on this PC (CLI --auto, Neiry SDK) before --rssi-monitor.',
    );
    await runBleRssiMonitor(options);
    process.exit(0);
  }

  // ─── Process Manager: check for other instances ────────────────────────
  if (command === 'status') {
    console.log('=== Neiry CLI Process Status ===\n');
    const running = processManager.getRunningInstance();
    if (running) {
      console.log(`🟢 Active instance found:`);
      console.log(`   PID: ${running.pid}`);
      console.log(`   Started: ${running.startTime}`);
      console.log(`   Command: ${running.command}`);
      console.log(`   Session: ${running.sessionDir}`);
      try {
        const proc = process.kill(running.pid, 0);
        console.log(`   Status: RUNNING`);
      } catch {
        console.log(`   Status: STALE (process dead, lock not cleared)`);
      }
    } else {
      console.log(`⚪ No active CLI instance found`);
    }

    // Also show all node processes
    console.log('\n--- All node processes ---');
    try {
      const { execSync } = await import('child_process');
      const output = execSync('tasklist /fi "imagename eq node.exe" /fo csv', { encoding: 'utf-8' });
      console.log(output);
    } catch {
      console.log('Could not list node processes');
    }
    process.exit(0);
  }

  if (command === 'kill-stale') {
    console.log('=== Killing stale CLI processes ===\n');

    // Strategy 1: Kill from PID file
    const result = processManager.killStaleProcesses();
    if (result.killed > 0) {
      console.log(`✅ Killed ${result.killed} stale process(es) from PID file`);
    }

    // Strategy 2: Kill all node processes running index.ts (except current)
    console.log('Scanning for orphan node processes...');
    try {
      const { execSync } = await import('child_process');
      const output = execSync('wmic process where "name=\'node.exe\'" get ProcessId,CommandLine /format:csv', { encoding: 'utf-8', timeout: 5000 });
      const lines = output.split('\n').filter((l: string) => l.trim() && !l.startsWith('Node'));
      let orphanKilled = 0;
      for (const line of lines) {
        const parts = line.split(',').map((p: string) => p.trim());
        if (parts.length >= 3) {
          const pid = parseInt(parts[parts.length - 1], 10);
          const cmd = parts.slice(1, parts.length - 1).join(',');
          if (cmd.includes('index.ts') && pid !== process.pid && !isNaN(pid)) {
            console.log(`  Found orphan: PID ${pid}`);
            try {
              process.kill(pid, 'SIGTERM');
              await new Promise(r => setTimeout(r, 500));
              try { process.kill(pid, 0); process.kill(pid, 'SIGKILL'); } catch { /* dead */ }
              orphanKilled++;
              console.log(`    ✅ Killed PID ${pid}`);
            } catch (e) {
              console.log(`    ⚠️ Failed to kill PID ${pid}: ${e instanceof Error ? e.message : String(e)}`);
            }
          }
        }
      }
      if (orphanKilled > 0) {
        console.log(`\n✅ Killed ${orphanKilled} orphan CLI process(es)`);
      } else if (result.killed === 0) {
        console.log(`⚪ No stale processes found`);
      }
    } catch (e) {
      console.log(`⚠️ WMIC scan failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (result.errors.length > 0) {
      console.log('Errors:');
      for (const err of result.errors) console.log(`  ⚠️ ${err}`);
    }
    process.exit(0);
  }

  // For auto/test-single modes: check lock and acquire
  if (command === 'auto' || command === 'test-single') {
    if (processManager.isAnotherInstanceRunning()) {
      const other = processManager.getRunningInstance();
      console.error(`\n❌ Another CLI instance is already running!`);
      console.error(`   PID: ${other?.pid}`);
      console.error(`   Started: ${other?.startTime}`);
      console.error(`   Session: ${other?.sessionDir}`);
      console.error(`\nUse --kill-stale to force kill, or --status to check.`);
      console.error(`Or use --release to gracefully hand over to SDK.\n`);
      process.exit(1);
    }
  }

  // ─── Graceful shutdown on SIGINT/SIGTERM ───────────────────────────────
  let shutdownInProgress = false;
  let orchestratorForShutdown: ConnectionOrchestrator | null = null;
  let watchdogForShutdown: ConnectionWatchdog | null = null;
  let adapterMonitorForShutdown: AdapterMonitor | null = null;
  let collectorForShutdown: EEGCollector | null = null;
  let statsIntervalForShutdown: NodeJS.Timeout | null = null;

  async function gracefulShutdown(signal: string) {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    console.log(`\n🛑 ${signal} received. Graceful shutdown in progress...`);

    try {
      if (statsIntervalForShutdown) clearInterval(statsIntervalForShutdown);
      watchdogForShutdown?.stop();
      adapterMonitorForShutdown?.stop();
      if (orchestratorForShutdown) {
        await orchestratorForShutdown.shutdown();
      }
      collectorForShutdown?.stop();
    } catch (e) {
      console.error('Shutdown error:', e);
    }

    logger.info('shutdown', `Graceful shutdown complete (${signal})`);
    logger.finalize();
    processManager.releaseLock();
    console.log('✅ Graceful shutdown complete. Device released.');
    process.exit(0);
  }

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  // Windows doesn't have SIGINT in the same way, but Node handles Ctrl+C
  if (process.platform === 'win32') {
    process.on('SIGBREAK', () => gracefulShutdown('SIGBREAK'));
  }

  // Setup directories
  const cfg = mergeConfig(userConfig);
  if (!existsSync(cfg.outputDir)) mkdirSync(cfg.outputDir, { recursive: true });
  if (!existsSync(cfg.logDir)) mkdirSync(cfg.logDir, { recursive: true });

  // Initialize logger
  resetLogger();
  const logger = new Logger({
    logDir: cfg.logDir,
    consoleLevel: verbose ? 'debug' : cfg.logLevel,
    fileLevel: 'debug',
    enableJson: true,
    enableMarkdown: true,
  });

  logger.info('init', '=== Neiry CLI started ===', {
    command,
    duration,
    config: cfg,
    nodeVersion: process.version,
    platform: process.platform,
  });

  // Diagnostics mode
  if (command === 'diagnose') {
    await runDiagnostics(logger);
    logger.finalize();
    process.exit(0);
  }

  // Diagnose-device mode: scan, connect, and profile one device with SDK cross-ref
  if (command === 'diagnose-device') {
    logger.info('init', '=== Device Diagnostics Mode (with SDK cross-reference) ===');
    const manager = new DeviceManager(logger, cfg);

    logger.info('discovery', 'Scanning for a device to profile...');
    const devices = await manager.scan();
    if (devices.length === 0) {
      logger.error('discovery', 'No devices found');
      logger.finalize();
      process.exit(1);
    }

    const device = devices[0];
    logger.info('discovery', `Selected: ${device.name} (${device.id})`);

    // Connect
    const connected = await manager.connect(device.id);
    if (!connected) {
      logger.error('connection', 'Failed to connect');
      logger.info('report', 'Troubleshooting:');
      logger.info('report', '  1. Device may be paired elsewhere — check Windows Bluetooth settings');
      logger.info('report', '  2. Power-cycle the device (hold button 5+ seconds)');
      logger.info('report', '  3. Run official Capsule app to verify device health');
      logger.finalize();
      process.exit(1);
    }

    // Profile with new diagnostics module
    const profile = await profileDevice(manager, device.id, logger);

    // Print summary
    logger.section('Device Profile Summary');
    logger.info('profile', `Name: ${profile.name}`);
    logger.info('profile', `Services found: ${profile.servicesFound}`);
    logger.info('profile', `Service UUIDs: ${profile.serviceUuids.join(', ') || 'none'}`);
    logger.info('profile', `Has Neiry service: ${profile.hasNeiryService}`);
    logger.info('profile', `Has DIS (0x180A): ${profile.hasDeviceInformationService}`);
    if (profile.batteryLevel !== undefined) {
      logger.info('profile', `Battery: ${profile.batteryLevel}%`);
    }

    if (profile.sdkCrossReference) {
      logger.section('SDK Cross-Reference');
      logger.info('sdk', `Match confidence: ${profile.sdkCrossReference.matchConfidence}`);
      for (const note of profile.sdkCrossReference.notes) {
        logger.info('sdk', `  ${note}`);
      }
      if (profile.sdkCrossReference.knownProfile) {
        const p = profile.sdkCrossReference.knownProfile;
        logger.info('sdk', `Validated EEG rate: ${p.eegSampleRate}Hz`);
        logger.info('sdk', `Validated channels: ${p.channelsBipolar.join(', ')}`);
      }
    }

    if (profile.issues.length > 0) {
      logger.section('Issues Found');
      for (const issue of profile.issues) {
        logger.error('profile', `  ⚠️ ${issue}`);
      }
    }

    if (profile.recommendations.length > 0) {
      logger.section('Recommendations');
      for (const rec of profile.recommendations) {
        logger.info('profile', `  ${rec}`);
      }
    }

    // Health score
    const healthScore = calculateDeviceHealthScore(profile, 1, connected ? 1 : 0);
    logger.section('Health Score');
    const healthEmoji = healthScore >= 80 ? '✅' : healthScore >= 50 ? '⚠️' : '🔴';
    logger.info('profile', `${healthEmoji} Device health: ${healthScore}/100`);

    // Disconnect
    await manager.disconnect(device.id);

    logger.finalize();
    process.exit(profile.issues.length > 0 ? 1 : 0);
  }

  // Test-single mode: connect one device, validate, start streaming, stop
  if (command === 'test-single') {
    logger.info('init', '=== Single Device Test Mode ===');
    
    let packetCount = 0;
    let sampleCount = 0;
    
    const manager = new DeviceManager(logger, cfg, {
      onNotifyRaw: (d, hex, bytes) => {
        logger.rx('streaming', `[${d.name}] ${hex.slice(0, 60)}... (${bytes}b)`, { deviceId: d.id });
      },
      onEEGData: (d, packet) => {
        if (!packet) return;
        packetCount++;
        const samples = Object.keys(packet.samples).length;
        sampleCount += samples;
        if (packetCount <= 5) {
          const chValues = Object.entries(packet.samples)
            .map(([ch, val]) => `${ch}=${(val as number).toFixed(1)}µV`)
            .join(', ');
          logger.debug('streaming', `[${d.name}] Packet #${packet.packetNum}: ${chValues}`, { deviceId: d.id });
        }
      },
    });

    logger.info('discovery', 'Scanning for a device...');
    const devices = await manager.scan();
    if (devices.length === 0) {
      logger.error('discovery', 'No devices found');
      logger.finalize();
      process.exit(1);
    }

    const device = devices[0];
    logger.info('discovery', `Selected: ${device.name} (${device.id})`);

    // Connect
    logger.info('connection', 'Connecting...');
    const connected = await manager.connect(device.id);
    if (!connected) {
      logger.error('connection', 'Failed to connect');
      logger.finalize();
      process.exit(1);
    }

    // Profile with SDK cross-reference
    const profile = await profileDevice(manager, device.id, logger);
    logger.info('profile', `Services: ${profile.servicesFound}, Neiry service: ${profile.hasNeiryService}`);

    // Validate protocol
    logger.info('validation', 'Validating protocol...');
    const validation = await manager.validateProtocol(device.id);
    logger.info('validation', `Service found: ${validation.serviceFound}`);
    logger.info('validation', `Characteristics: ${JSON.stringify(validation.characteristicsFound)}`);

    // Start streaming
    logger.info('streaming', 'Starting EEG stream...');
    const streaming = await manager.startSignal(device.id);
    if (streaming) {
      logger.success('streaming', 'EEG streaming started!');
      logger.info('streaming', 'Collecting for 10 seconds...');
      await new Promise((r) => setTimeout(r, 10000));

      logger.info('streaming', `Collection complete: ${packetCount} packets, ${sampleCount} samples`);
      logger.info('streaming', 'Stopping...');
      await manager.stopSignal(device.id);
    } else {
      logger.error('streaming', 'Failed to start streaming');
    }

    // Disconnect
    await manager.disconnect(device.id);

    logger.finalize();
    process.exit(streaming ? 0 : 1);
  }

  // SDK-compare mode: show SDK profiles vs BLE scan results
  if (command === 'sdk-compare') {
    logger.info('init', '=== SDK Profile Comparison ===');
    logger.info('sdk', 'SDK-validated device profiles:');
    
    for (const [serial, profile] of Object.entries(KNOWN_DEVICE_PROFILES)) {
      logger.info('sdk', `  [${serial}] ${profile.name} (${profile.type})`);
      logger.info('sdk', `    EEG: ${profile.eegSampleRate}Hz, MEMS: ${profile.memsSampleRate}Hz, PPG: ${profile.ppgSampleRate}Hz`);
      logger.info('sdk', `    Channels: ${profile.channelsBipolar.join(', ')}`);
      logger.info('sdk', `    Signal+Resist: ${profile.supportsSignalAndResist}`);
      logger.info('sdk', `    Validated: ${profile.validatedAt}`);
    }

    logger.info('sdk', '');
    logger.info('sdk', 'Now scanning for BLE devices to compare...');
    
    const manager = new DeviceManager(logger, cfg);
    const devices = await manager.scan();
    
    if (devices.length === 0) {
      logger.warn('sdk', 'No BLE devices found during scan');
    } else {
      logger.info('sdk', `Found ${devices.length} BLE device(s):`);
      for (const d of devices) {
        const known = Object.values(KNOWN_DEVICE_PROFILES).find(
          p => d.name?.includes(p.name) || d.name?.includes(p.serial)
        );
        if (known) {
          logger.success('sdk', `  ✅ ${d.name} (${d.id}) — MATCHES SDK profile ${known.serial}`);
        } else {
          logger.warn('sdk', `  ⚠️ ${d.name} (${d.id}) — UNKNOWN device, not in SDK database`);
        }
      }
    }

    logger.finalize();
    process.exit(0);
  }

  // History mode: show connection history for all or specific device
  if (command === 'history' || command === 'history-device') {
    const history = new ConnectionHistory(cfg.logDir);
    const targetId = historyDeviceId;

    if (targetId) {
      // Specific device
      const summary = history.getDeviceSummary(targetId);
      if (!summary) {
        logger.warn('report', `No history found for device ${targetId}`);
      } else {
        logger.section(`History: ${summary.deviceName} (${targetId})`);
        logger.info('report', `Total connections: ${summary.totalConnections} (${summary.successfulConnections} OK, ${summary.failedConnections} fail)`);
        logger.info('report', `Stream sessions: ${summary.totalStreamSessions}`);
        logger.info('report', `Total samples: ${summary.totalSamplesReceived}`);
        logger.info('report', `Avg connect time: ${summary.averageConnectTimeMs}ms`);
        logger.info('report', `Last seen: ${summary.lastSeen}`);
        if (summary.lastBatteryLevel !== undefined) {
          logger.info('report', `Last battery: ${summary.lastBatteryLevel}%`);
        }
        logger.info('report', `Health trend: ${summary.healthTrend}`);
        if (summary.failurePatterns.length > 0) {
          logger.info('report', 'Failure patterns:');
          for (const fp of summary.failurePatterns) {
            logger.warn('report', `  ${fp.code}: ${fp.count}x`);
          }
        }
        logger.info('report', '');
        logger.info('report', 'Recent events:');
        const recent = history.getRecentEvents(targetId, 10);
        for (const ev of recent) {
          const emoji = { scan: '🔍', connect_attempt: '🔗', connect_success: '✅', connect_fail: '❌',
                         disconnect: '🛑', stream_start: '▶️', stream_stop: '⏹️', stream_data: '📊',
                         error: '⚠️', profile: '🔬' }[ev.event] || '•';
          logger.info('report', `  ${emoji} ${ev.ts.slice(11,19)} ${ev.event}${ev.errorCode ? ` [${ev.errorCode}]` : ''}${ev.notes ? `: ${ev.notes}` : ''}`);
        }
      }
    } else {
      // All devices
      const summaries = history.getAllSummaries();
      if (summaries.length === 0) {
        logger.warn('report', 'No connection history found');
      } else {
        logger.section('Connection History Summary');
        for (const s of summaries) {
          const trendEmoji = { improving: '📈', stable: '➡️', degrading: '📉', unknown: '❓' }[s.healthTrend];
          const healthPct = s.totalConnections > 0 ? Math.round((s.successfulConnections / s.totalConnections) * 100) : 0;
          logger.info('report', `${trendEmoji} ${s.deviceName} (${s.deviceId}): ${s.successfulConnections}/${s.totalConnections} OK (${healthPct}%), ${s.totalStreamSessions} streams, last ${s.lastSeen.slice(0,10)}`);
        }
      }
    }

    logger.finalize();
    process.exit(0);
  }

  // Release mode: gracefully release all connected devices (for SDK handover)
  if (command === 'release') {
    logger.section('Device Release');

    // ── Strategy 1: Try previously paired devices from browser registry ──
    const bluetooth = new Bluetooth();
    const knownDevices = await bluetooth.getDevices();
    const neiryKnown = knownDevices.filter(d => d.name?.toLowerCase().includes('headband'));

    if (neiryKnown.length > 0) {
      logger.info('release', `Found ${neiryKnown.length} paired device(s) in browser registry`);
      for (const d of neiryKnown) {
        await releaseDevice(d, logger);
      }
    }

    // ── Strategy 2: Active BLE scan for devices stuck in streaming mode ──
    logger.info('release', 'Starting active BLE scan for devices in streaming mode...');
    try {
      const scanned = await bluetooth.requestDevice({
        filters: [{ namePrefix: 'Headband' }],
        optionalServices: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
      });
      if (scanned) {
        logger.info('release', `Found streaming device: ${scanned.name} (${scanned.id})`);
        await releaseDevice(scanned, logger);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('cancelled') || msg.includes('NotFoundError')) {
        logger.info('release', 'Scan cancelled or no devices found in range');
      } else {
        logger.warn('release', `Scan error: ${msg}`);
      }
    }

    // ── Strategy 3: Windows PnP reset for stubborn devices ──
    logger.info('release', 'Checking Windows BLE adapter state...');
    try {
      const { execSync } = await import('child_process');
      const result = execSync('powershell -Command "Get-PnpDevice -Class Bluetooth | Where-Object { $_.FriendlyName -like \'*Headband*\' } | Select-Object FriendlyName, Status, InstanceId"', { encoding: 'utf-8', timeout: 5000 });
      if (result.trim()) {
        logger.info('release', 'Found Bluetooth PnP devices:\n' + result);
        // Reset any devices with Error status
        const lines = result.split('\n');
        const errorLines = lines.filter((l: string) => l.includes('Error') && l.includes('DEV_'));
        if (errorLines.length > 0) {
          logger.warn('release', `Found ${errorLines.length} device(s) with Error status — attempting auto-reset...`);
          for (const line of errorLines) {
            const match = line.match(/DEV_([0-9A-F]+)/i);
            if (match) {
              const mac = match[1];
              // Find full InstanceId
              const instanceMatch = line.match(/(BTHLE\\DEV_[0-9A-F]+\\[0-9A-Z&]+)/i);
              if (instanceMatch) {
                const instanceId = instanceMatch[1];
                logger.info('release', `Resetting device ${mac}...`);
                try {
                  execSync(`powershell -Command "Disable-PnpDevice -InstanceId '${instanceId}' -Confirm:\$false; Start-Sleep 1; Enable-PnpDevice -InstanceId '${instanceId}' -Confirm:\$false"`, { encoding: 'utf-8', timeout: 15000 });
                  logger.success('release', `Device ${mac} reset successfully`);
                } catch (resetErr) {
                  logger.warn('release', `Auto-reset failed for ${mac}: ${resetErr instanceof Error ? resetErr.message : String(resetErr)}`);
                }
              }
            }
          }
        }
      } else {
        logger.info('release', 'No Headband devices in Windows PnP registry');
      }
    } catch {
      // ignore
    }

    logger.info('release', 'Waiting 3s for BLE stack cleanup...');
    await new Promise(r => setTimeout(r, 3000));

    logger.success('release', 'Release complete. Device is ready for SDK connection.');
    logger.finalize();
    process.exit(0);
  }

  // Helper: release a single device
  async function releaseDevice(d: BluetoothDevice, logger: Logger): Promise<void> {
    const serial = DEVICE_SERIALS[d.id.toLowerCase()] || 'unknown';
    logger.info('release', `Releasing ${d.name} (${d.id}, serial=${serial})...`);
    try {
      const gatt = await d.gatt.connect();
      const service = await gatt.getPrimaryService('6e400001-b5a3-f393-e0a9-e50e24dcca9e');
      const writeChar = await service.getCharacteristic('6e400002-b5a3-f393-e0a9-e50e24dcca9e');
      const notifyChar = await service.getCharacteristic('6e400003-b5a3-f393-e0a9-e50e24dcca9e');

      // Send GO_IDLE (0x02)
      logger.tx('release', `GO_IDLE [0x02] → ${d.id}`);
      await writeChar.writeValue(new Uint8Array([0x02]).buffer as ArrayBuffer);
      await new Promise(r => setTimeout(r, 100));

      // Stop notifications
      try { await notifyChar.stopNotifications(); } catch { /* ignore */ }

      // Disconnect GATT
      gatt.disconnect();
      logger.success('release', `${d.name} (${serial}) released successfully`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      logger.warn('release', `Failed to release ${d.id}: ${msg}`);
    }
  }

  // Auto mode
  if (command === 'auto') {
    const sessionDir = join(cfg.outputDir, `session_${Date.now()}`);
    mkdirSync(sessionDir, { recursive: true });

    // Acquire process lock
    const lockAcquired = processManager.acquireLock(`auto --max-devices ${cfg.maxDevices} --duration ${duration}`, sessionDir);
    if (!lockAcquired) {
      const other = processManager.getRunningInstance();
      logger.error('init', `Failed to acquire lock — another instance is running (PID ${other?.pid})`);
      console.error(`\n❌ Another CLI instance is already running!`);
      console.error(`   PID: ${other?.pid}, started: ${other?.startTime}`);
      console.error(`   Use --kill-stale to force kill, or --status to check.\n`);
      process.exit(1);
    }
    logger.info('init', `Process lock acquired (PID ${process.pid})`);

    // Ensure lock is released on exit
    process.on('exit', () => processManager.releaseLock());

    // Initialize components
    const collector = new EEGCollector(logger, cfg, sessionDir);
    const manager = new DeviceManager(logger, cfg, {
      onDeviceDiscovered: (d) => {
        logger.info('discovery', `Discovered: ${d.name} (${d.deviceType})`, { deviceId: d.id });
      },
      onDeviceConnected: (d) => {
        logger.success('connection', `${d.name} connected`, { deviceId: d.id, battery: d.batteryLevel });
        // Register device for LSL streaming
        const serial = DEVICE_SERIALS[d.id.toLowerCase()];
        void collector.registerLSLDevice(d.id, d.name, d.settings.channels, d.settings.sampleRate || 250, serial);
        // Send battery status via OSC
        const battery = d.batteryLevel ?? 100;
        batterySender.sendBattery(d.id, serial || d.id, battery);
        batterySender.sendConnectionStatus(d.id, serial || d.id, true);
      },
      onDeviceDisconnected: (d) => {
        logger.warn('connection', `${d.name} disconnected`, { deviceId: d.id });
        const serial = DEVICE_SERIALS[d.id.toLowerCase()];
        batterySender.sendConnectionStatus(d.id, serial || d.id, false);
      },
      onDeviceError: (d, err) => {
        logger.error('connection', `${d.name} error: ${err}`, { deviceId: d.id });
      },
      onEEGData: (d, packet) => {
        if (!packet) return;
        const samples = packet.samples;
        const points = Object.entries(samples).map(([channel, value]) => ({
          timestamp: packet.timestamp,
          channel,
          value: value as number,
        }));
        // Bipolar derivations for direct SDK comparison
        if (samples['O1'] !== undefined && samples['T3'] !== undefined) {
          points.push({
            timestamp: packet.timestamp,
            channel: 'O1-T3',
            value: (samples['O1'] as number) - (samples['T3'] as number),
          });
        }
        if (samples['O2'] !== undefined && samples['T4'] !== undefined) {
          points.push({
            timestamp: packet.timestamp,
            channel: 'O2-T4',
            value: (samples['O2'] as number) - (samples['T4'] as number),
          });
        }
        collector.addPoints(d.id, d.name, points);
        watchdog.onPacketReceived(d.id);
      },
      onNotifyRaw: (d, hex, bytes) => {
        logger.rx('streaming', `[${d.name}] ${hex} (${bytes}b)`, { deviceId: d.id });
      },
    });

    const orchestrator = new ConnectionOrchestrator(manager, logger, cfg);
    const watchdog = new ConnectionWatchdog(manager, orchestrator, logger);
    const adapterMonitor = new AdapterMonitor(logger);

    // Store refs for graceful shutdown
    orchestratorForShutdown = orchestrator;
    watchdogForShutdown = watchdog;
    adapterMonitorForShutdown = adapterMonitor;
    collectorForShutdown = collector;

    // Start adapter monitoring
    adapterMonitor.start();

    // IPC control channel for per-device commands from gateway
    process.on('message', async (msg: unknown) => {
      if (!msg || typeof msg !== 'object') return;
      const { id, action, deviceId } = msg as { id?: string; action?: string; deviceId?: string };
      if (!action) return;

      // G-D: gateway fan-out actions (no deviceId).
      if (!deviceId) {
        if (!id || !process.send) return;
        let ok = false;
        let msgOut = '';
        try {
          switch (action) {
            case 'disconnect_all': {
              for (const d of manager.getDevices()) {
                if (d.state !== 'disconnected') {
                  await manager.disconnect(d.id);
                }
              }
              ok = true;
              msgOut = 'All devices disconnected';
              break;
            }
            case 'connect_all': {
              const discovered = manager.getDevices();
              if (discovered.length === 0) {
                ok = true;
                msgOut = 'No devices discovered. Run scan first.';
                break;
              }
              const targets = discovered.filter(
                (d) => d.state === 'disconnected' || d.state === 'error',
              );
              if (targets.length === 0) {
                ok = true;
                msgOut = 'All discovered devices are already connected.';
                break;
              }
              const parts: string[] = [];
              for (const d of targets) {
                try {
                  const result = await orchestrator.connectAndValidate(d);
                  parts.push(
                    `${d.name}: ${result.connected ? 'connected' : result.error || 'failed'}`,
                  );
                  if (result.connected) ok = true;
                } catch (e) {
                  parts.push(`${d.name}: ${e instanceof Error ? e.message : String(e)}`);
                }
                await new Promise((r) => setTimeout(r, 400));
              }
              msgOut = parts.join('; ');
              break;
            }
            case 'start_all': {
              const connected = manager.getDevices().filter((d) => d.state === 'connected');
              if (connected.length === 0) {
                msgOut = 'No connected devices. Connect devices first.';
                break;
              }
              const parts: string[] = [];
              for (const d of connected) {
                if (d.isStreaming) {
                  parts.push(`${d.name}: already streaming`);
                  ok = true;
                  continue;
                }
                const started = await manager.startSignal(d.id);
                parts.push(`${d.name}: ${started ? 'streaming' : 'start failed'}`);
                if (started) ok = true;
                await new Promise((r) => setTimeout(r, 200));
              }
              msgOut = parts.join('; ');
              break;
            }
            case 'stop_all': {
              const streaming = manager.getDevices().filter((d) => d.isStreaming);
              if (streaming.length === 0) {
                ok = true;
                msgOut = 'No devices were streaming.';
                break;
              }
              const parts: string[] = [];
              for (const d of streaming) {
                const stopped = await manager.stopSignal(d.id);
                parts.push(`${d.name}: ${stopped ? 'stopped' : 'stop failed'}`);
                if (stopped) ok = true;
                await new Promise((r) => setTimeout(r, 200));
              }
              msgOut = parts.join('; ');
              break;
            }
            case 'ble_rescan': {
              await manager.scan();
              ok = true;
              msgOut = 'BLE scan refreshed';
              break;
            }
            default:
              msgOut = `Unknown broadcast action: ${action}`;
          }
        } catch (e) {
          msgOut = e instanceof Error ? e.message : String(e);
        }
        process.send({ type: 'ack', id, action, success: ok, message: msgOut });
        return;
      }

      let success = false;
      let message = '';

      try {
        switch (action) {
          case 'connect': {
            const device = manager.getDevice(deviceId);
            if (!device) {
              message = `Device ${deviceId} not found. Run scan first.`;
              break;
            }
            if (device.state === 'connected') {
              success = true;
              message = device.isStreaming ? 'Already connected and streaming' : 'Already connected';
              break;
            }
            const result = await orchestrator.connectAndValidate(device);
            success = result.connected;
            message = result.connected ? 'Connected' : (result.error || 'Connection failed');
            break;
          }
          case 'disconnect': {
            const device = manager.getDevice(deviceId);
            if (!device) { message = 'Device not found'; break; }
            await manager.disconnect(deviceId);
            success = true;
            message = 'Disconnected';
            break;
          }
          case 'start': {
            const device = manager.getDevice(deviceId);
            if (!device) { message = 'Device not found'; break; }
            if (device.isStreaming) { success = true; message = 'Already streaming'; break; }
            const ok = await manager.startSignal(deviceId);
            success = ok;
            message = ok ? 'Streaming started' : 'Failed to start streaming';
            break;
          }
          case 'stop': {
            const device = manager.getDevice(deviceId);
            if (!device) { message = 'Device not found'; break; }
            const ok = await manager.stopSignal(deviceId);
            success = ok;
            message = ok ? 'Streaming stopped' : 'Failed to stop streaming';
            break;
          }
          default:
            message = `Unknown per-device action: ${action}`;
        }
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
      }

      if (process.send) {
        process.send({ type: 'ack', id, action, deviceId, success, message });
      }
    });

    // Verify Bluetooth is enabled before scanning
    const btCheck = new Bluetooth();
    const available = await btCheck.getAvailability();
    if (!available) {
      logger.error('init', 'Bluetooth не запущен. Включите Bluetooth в Windows и повторите попытку.');
      logger.finalize();
      process.exit(1);
    }

    // Start collection
    await collector.start();

    // Run auto-connect
    const report = await orchestrator.runAuto(cfg.maxDevices);

    // Stay online for Gateway IPC when nothing auto-connected (headsets off / later pairing).
    if (report.connected === 0) {
      logger.warn(
        'report',
        'No devices auto-connected — process stays up for Gateway (dashboard Scan/Connect when ready). Ctrl+C to exit.',
      );
      logger.section('Hints');
      logger.info('report', 'Power on headbands in range; ensure Bluetooth is on.');
      logger.info('report', 'Diagnostics: npx tsx src/core/index.ts --diagnose --verbose');
      await new Promise(() => {});
    }

    // Register connected devices with watchdog
    for (const device of manager.getDevices()) {
      if (device.state === 'connected') {
        watchdog.registerDevice(device.id);
      }
    }
    watchdog.start();

    // Start periodic stats reporting (every 5s)
    const statsInterval = setInterval(() => {
      for (const device of manager.getDevices()) {
        if (device.isStreaming) {
          const serial = DEVICE_SERIALS[device.id.toLowerCase()] || device.id;
          const s = device.stats;
          batterySender.sendStats(device.id, serial, s.packetsReceived, s.packetLossPercent, s.effectiveSampleRate);
        }
      }
    }, 5000);
    statsIntervalForShutdown = statsInterval;

    // Collect data for specified duration (0 = infinite)
    if (duration > 0) {
      logger.info('streaming', `Collecting EEG data for ${duration} seconds...`);
      logger.info('streaming', `Output: ${sessionDir}`);
      await new Promise((resolve) => setTimeout(resolve, duration * 1000));

      // Shutdown
      clearInterval(statsInterval);
      watchdog.stop();
      adapterMonitor.stop();
      await orchestrator.shutdown();
      collector.stop();
    } else {
      logger.info('streaming', 'Collecting EEG data indefinitely. Press Ctrl+C for graceful shutdown...');
      logger.info('streaming', `Output: ${sessionDir}`);
      // Keep running until Ctrl+C triggers graceful shutdown
      await new Promise(() => {});
    }

    // Final report
    logger.section('Collection Summary');
    logger.info('report', `Session directory: ${sessionDir}`);
    logger.info('report', `Devices discovered: ${report.discovered}`);
    logger.info('report', `Devices connected: ${report.connected}`);
    logger.info('report', `Devices streaming: ${report.streaming}`);

    const stats = collector.getStats();
    for (const stat of stats) {
      logger.info('report', `  ${stat.deviceId}: ${stat.rowCount} rows → ${stat.filePath}`);
    }

    for (const rec of report.recommendations) {
      logger.info('report', rec);
    }

    logger.finalize();
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
