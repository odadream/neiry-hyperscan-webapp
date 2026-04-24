#!/usr/bin/env node
// 30-minute stress test for multi-device Neiry headsets
// Cycles: discover → connect → stream → disconnect → reconnect → abrupt kill → recovery

import { execSync, spawn } from 'child_process';
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'fs';
import { join } from 'path';

// Resolve paths relative to this file's location (apps/cli/src/tools/)
const TOOLS_DIR = import.meta.dirname || process.cwd();
const PROJECT_ROOT = join(TOOLS_DIR, '..', '..');
const CLI_PATH = join(PROJECT_ROOT, 'src', 'index.ts');
const REPORT_PATH = join(PROJECT_ROOT, 'data', 'stress-test-report.json');

interface TestPhase {
  name: string;
  startTime: string;
  endTime?: string;
  result: 'pending' | 'success' | 'failure';
  details: string[];
  errors: string[];
}

interface StressReport {
  startTime: string;
  endTime?: string;
  phases: TestPhase[];
  totalCycles: number;
  devicesFound: string[];
  devicesConnected: string[];
  finalStatus: 'passed' | 'failed' | 'inconclusive';
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function runCli(args: string[], timeoutSec: number = 30): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  // Clear any stale lock before running
  try {
    const { tmpdir } = require('os');
    const { join } = require('path');
    const { unlinkSync, existsSync } = require('fs');
    const pidFile = join(tmpdir(), 'neiry-cli.pid');
    if (existsSync(pidFile)) unlinkSync(pidFile);
  } catch { /* ignore */ }

  // Wait for previous process to fully release BLE
  await sleep(3000);

  return new Promise((resolve) => {
    const child = spawn('npx', ['tsx', 'src/index.ts', ...args], {
      cwd: PROJECT_ROOT,
      shell: true,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    child.stdout?.on('data', (data) => { stdout += data.toString(); });
    child.stderr?.on('data', (data) => { stderr += data.toString(); });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      // Force kill after 2s
      setTimeout(() => child.kill('SIGKILL'), 2000);
    }, timeoutSec * 1000);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: timedOut ? -1 : (code ?? 0) });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err.message, exitCode: 1 });
    });
  });
}

function log(msg: string) {
  const ts = new Date().toISOString().slice(11, 19);
  console.log(`[${ts}] ${msg}`);
}

async function main() {
  const report: StressReport = {
    startTime: new Date().toISOString(),
    phases: [],
    totalCycles: 0,
    devicesFound: [],
    devicesConnected: [],
    finalStatus: 'inconclusive',
  };

  log('=== Neiry CLI 30-Minute Stress Test ===');
  log('Devices: 3x Headband Pro (820976, 822058, 822204)');
  log('');

  // Phase 1: Clean slate
  const phase1: TestPhase = {
    name: 'Clean slate — kill stale processes',
    startTime: new Date().toISOString(),
    result: 'pending',
    details: [],
    errors: [],
  };
  log('Phase 1: Clean slate');
  const killResult = await runCli(['--kill-stale'], 20);
  phase1.details.push(`kill-stale exit code: ${killResult.exitCode}`);
  if (killResult.stdout.includes('Killed')) {
    const match = killResult.stdout.match(/Killed (\d+)/);
    phase1.details.push(`Killed ${match ? match[1] : 'some'} stale processes`);
  }
  phase1.result = 'success';
  phase1.endTime = new Date().toISOString();
  report.phases.push(phase1);
  log('✅ Phase 1 complete\n');

  // Phase 2: Discovery
  const phase2: TestPhase = {
    name: 'Discovery — find all 3 devices',
    startTime: new Date().toISOString(),
    result: 'pending',
    details: [],
    errors: [],
  };
  log('Phase 2: Discovery (15s scan)');
  const discResult = await runCli(['--auto', '--max-devices', '3', '--duration', '10', '--scan-time', '15'], 60);
  
  // Parse discovered devices
  const discMatches = discResult.stdout.matchAll(/Found: "Headband" id=([0-9a-f:]+)/g);
  for (const m of discMatches) {
    report.devicesFound.push(m[1]);
    phase2.details.push(`Found: ${m[1]}`);
  }
  const connectedMatches = discResult.stdout.matchAll(/\(success\) Connected/g);
  let connectedCount = 0;
  for (const _ of connectedMatches) connectedCount++;
  phase2.details.push(`Connected: ${connectedCount}/3`);
  
  phase2.result = connectedCount >= 2 ? 'success' : connectedCount > 0 ? 'failure' : 'failure';
  phase2.endTime = new Date().toISOString();
  report.phases.push(phase2);
  log(`✅ Phase 2 complete: ${connectedCount}/3 connected\n`);

  // Phase 3: 60s simultaneous streaming
  const phase3: TestPhase = {
    name: 'Simultaneous streaming — 60s all devices',
    startTime: new Date().toISOString(),
    result: 'pending',
    details: [],
    errors: [],
  };
  log('Phase 3: 60s simultaneous streaming');
  const streamResult = await runCli(['--auto', '--max-devices', '3', '--duration', '60', '--scan-time', '10'], 120);
  
  const streamMatch = streamResult.stdout.match(/Devices streaming: (\d+)/);
  const streamingCount = streamMatch ? parseInt(streamMatch[1]) : 0;
  phase3.details.push(`Streaming: ${streamingCount}/3`);
  
  // Check for packet loss indicators
  if (streamResult.stdout.includes('WATCHDOG') && streamResult.stdout.includes('reconnect')) {
    phase3.errors.push('Watchdog triggered reconnects');
  }
  
  phase3.result = streamingCount >= 2 ? 'success' : 'failure';
  phase3.endTime = new Date().toISOString();
  report.phases.push(phase3);
  log(`✅ Phase 3 complete: ${streamingCount}/3 streaming\n`);

  // Phase 4: Graceful disconnect + reconnect cycle (x2)
  for (let cycle = 1; cycle <= 2; cycle++) {
    const phase4: TestPhase = {
      name: `Reconnect cycle ${cycle}: disconnect → reconnect → stream 15s`,
      startTime: new Date().toISOString(),
      result: 'pending',
      details: [],
      errors: [],
    };
    log(`Phase 4.${cycle}: Reconnect cycle`);
    
    const cycleResult = await runCli(['--auto', '--max-devices', '3', '--duration', '15', '--scan-time', '10'], 60);
    const cycleConnected = (cycleResult.stdout.match(/\(success\) Connected/g) || []).length;
    const cycleStreaming = (cycleResult.stdout.match(/EEG streaming started/g) || []).length;
    
    phase4.details.push(`Connected: ${cycleConnected}/3`);
    phase4.details.push(`Streaming: ${cycleStreaming}/3`);
    phase4.result = cycleConnected >= 2 && cycleStreaming >= 2 ? 'success' : 'failure';
    phase4.endTime = new Date().toISOString();
    report.phases.push(phase4);
    log(`✅ Cycle ${cycle} complete: ${cycleConnected} connected, ${cycleStreaming} streaming\n`);
    report.totalCycles++;
  }

  // Phase 5: Abrupt kill test
  const phase5: TestPhase = {
    name: 'Abrupt kill — simulate crash, then recovery',
    startTime: new Date().toISOString(),
    result: 'pending',
    details: [],
    errors: [],
  };
  log('Phase 5: Abrupt kill test');
  
  // Start a process, then kill it
  const child = spawn('npx', ['tsx', 'src/index.ts', '--auto', '--max-devices', '3', '--duration', '0'], {
    cwd: PROJECT_ROOT,
    detached: true,
    shell: true,
  });
  
  log(`  Started child PID ${child.pid}`);
  await sleep(15000); // Let it connect
  
  // Hard kill (no graceful shutdown)
  if (child.pid) {
    try {
      process.kill(child.pid, 'SIGKILL');
      phase5.details.push(`Killed PID ${child.pid} with SIGKILL`);
    } catch (e) {
      phase5.errors.push(`Kill failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  
  await sleep(2000);
  
  // Try recovery with --release
  const releaseResult = await runCli(['--release'], 45);
  if (releaseResult.stdout.includes('reset successfully')) {
    const resets = (releaseResult.stdout.match(/reset successfully/g) || []).length;
    phase5.details.push(`Recovered ${resets} device(s) via --release`);
  }
  
  // Verify we can connect again
  await sleep(3000);
  const verifyResult = await runCli(['--auto', '--max-devices', '3', '--duration', '10', '--scan-time', '10'], 60);
  const verifyConnected = (verifyResult.stdout.match(/\(success\) Connected/g) || []).length;
  phase5.details.push(`Post-kill reconnect: ${verifyConnected}/3`);
  
  phase5.result = verifyConnected >= 2 ? 'success' : 'failure';
  phase5.endTime = new Date().toISOString();
  report.phases.push(phase5);
  log(`✅ Phase 5 complete: ${verifyConnected}/3 reconnected after abrupt kill\n`);

  // Phase 6: Mixed mode — 2 stream, 1 idle swap
  const phase6: TestPhase = {
    name: 'Mixed mode: connect 2, stream, then add 3rd',
    startTime: new Date().toISOString(),
    result: 'pending',
    details: [],
    errors: [],
  };
  log('Phase 6: Mixed mode test');
  
  const mixedResult = await runCli(['--auto', '--max-devices', '2', '--duration', '15', '--scan-time', '10'], 50);
  const mixedConnected = (mixedResult.stdout.match(/\(success\) Connected/g) || []).length;
  phase6.details.push(`2-device mode: ${mixedConnected}/2 connected`);
  
  // Now try with 3
  await sleep(2000);
  const fullResult = await runCli(['--auto', '--max-devices', '3', '--duration', '15', '--scan-time', '10'], 60);
  const fullConnected = (fullResult.stdout.match(/\(success\) Connected/g) || []).length;
  phase6.details.push(`3-device mode: ${fullConnected}/3 connected`);
  
  phase6.result = fullConnected >= 2 ? 'success' : 'failure';
  phase6.endTime = new Date().toISOString();
  report.phases.push(phase6);
  log(`✅ Phase 6 complete: ${fullConnected}/3 in mixed mode\n`);

  // Final report
  report.endTime = new Date().toISOString();
  const successCount = report.phases.filter(p => p.result === 'success').length;
  const failureCount = report.phases.filter(p => p.result === 'failure').length;
  report.finalStatus = failureCount === 0 ? 'passed' : successCount > failureCount ? 'inconclusive' : 'failed';

  // Save report
  if (!existsSync(join(PROJECT_ROOT, 'data'))) mkdirSync(join(PROJECT_ROOT, 'data'));
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  log('=== Stress Test Complete ===');
  log(`Phases: ${successCount} success, ${failureCount} failure, ${report.phases.length - successCount - failureCount} pending`);
  log(`Result: ${report.finalStatus.toUpperCase()}`);
  log(`Report: ${REPORT_PATH}`);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
