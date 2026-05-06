// Executes dashboard commands by spawning or signaling CLI processes,
// proxying to the DSP control server (G-D D-3), or running internal Gateway
// sequencers (G-D D-7 system reboot).

import { DEVICE_REGISTRY } from 'neiry-ble-core';
import { spawn, execSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

const PID_FILE = join(tmpdir(), 'neiry-cli.pid');
const CLI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'cli');
const TSX_CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const DSP_CONTROL_URL =
  process.env.DSP_CONTROL_URL?.trim() ||
  `http://127.0.0.1:${process.env.DSP_CONTROL_PORT || '8082'}`;

/** Headless / audit stack: no BLE; avoid long CLI exec or IPC waits on command.ack probes. */
function gatewayBleOrchestrationDisabled(): boolean {
  const v = process.env.GATEWAY_SKIP_LSL?.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/** When false (default), `scan` does not spawn Windows CLI — ESP-primary safe. Set via `start-services.ps1 -WithCli`. */
function gatewayScanUsesCli(): boolean {
  const v = process.env.GATEWAY_SCAN_USES_CLI?.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

export type CommandScope = 'global' | 'device' | 'session' | 'calibration' | 'system' | 'fleet';

export interface CommandResult {
  success: boolean;
  message: string;
}

/** Minimal row from `Unifier` for ESP32-bridge stream relay (no circular import). */
export interface IngressDeviceRow {
  deviceId: string;
  connectionState: 'disconnected' | 'connecting' | 'connected' | 'streaming';
  source?: 'esp32' | 'cli' | 'osc';
  moduleId?: string;
}

export interface ScopedCommand {
  scope: CommandScope;
  action: string;
  deviceId?: string;
  params?: Record<string, unknown>;
  /** Optional correlation id, surfaced verbatim on the resulting ack. */
  id?: string;
}

interface PendingCommand {
  resolve: (result: CommandResult) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export class CommandExecutor {
  private cliProc?: ReturnType<typeof spawn>;
  private pendingCommands = new Map<string, PendingCommand>();
  private getIngressSnapshot?: () => IngressDeviceRow[];

  /** Wired from `index.ts` after `Unifier` exists — drives ESP32 `stream.*` relay. */
  setIngressSnapshotProvider(fn: () => IngressDeviceRow[]): void {
    this.getIngressSnapshot = fn;
  }

  /** Legacy single-arg entry (still used by older `command.ack` paths). */
  async execute(action: string, deviceId?: string): Promise<CommandResult> {
    return this.executeScoped(this.classifyLegacy(action, deviceId));
  }

  async executeScoped(cmd: ScopedCommand): Promise<CommandResult> {
    switch (cmd.scope) {
      case 'global':
        return this.executeGlobal(cmd.action);
      case 'device':
        return this.executeDevice(cmd.action, cmd.deviceId, cmd.params);
      case 'session':
        return this.executeSession(cmd.action, cmd.params);
      case 'calibration':
        return this.executeCalibration(cmd.action, cmd.deviceId);
      case 'system':
        return this.executeSystem(cmd.action);
      case 'fleet':
        return this.executeFleet(cmd.action, cmd.params);
      default:
        return { success: false, message: `Unknown scope: ${String(cmd.scope)}` };
    }
  }

  // --- Routing helpers ----------------------------------------------------

  private classifyLegacy(action: string, deviceId?: string): ScopedCommand {
    if (action === 'start_all' || action === 'stop_all' || action === 'scan' ||
        action === 'release' || action === 'pair_mode' || action === 'rescan' ||
        action === 'connect_all' || action === 'disconnect_all') {
      return { scope: 'global', action };
    }
    if (action === 'connect' || action === 'disconnect' || action === 'start' ||
        action === 'stop' || action === 'validate' || action === 'bipolar.toggle') {
      return { scope: 'device', action, deviceId };
    }
    return { scope: 'global', action };
  }

  private async executeGlobal(action: string): Promise<CommandResult> {
    switch (action) {
      case 'start_all': {
        if (!gatewayBleOrchestrationDisabled()) {
          const espFirst = await this.tryEspIngressStreamAction('start');
          if (espFirst !== null) {
            return espFirst;
          }
        }
        if (this.cliProc && !this.cliProc.killed) {
          return this.sendCLIBroadcast('start_all');
        }
        if (gatewayScanUsesCli()) {
          return this.startCLI();
        }
        return {
          success: false,
          message:
            'start_all: no ESP devices to start (fleet ingress empty). Start ESP fleet + bridges first, merge targetMacs into esp32-modules.json, connect headsets. CLI not auto-started (ESP-primary). Use launcher -WithCli only for Windows BLE.',
        };
      }
      case 'stop_all': {
        if (!gatewayBleOrchestrationDisabled()) {
          const espFirst = await this.tryEspIngressStreamAction('stop');
          if (espFirst !== null) {
            return espFirst;
          }
        }
        if (this.cliProc && !this.cliProc.killed) {
          return this.sendCLIBroadcast('stop_all');
        }
        return {
          success: true,
          message: 'No streaming devices (ESP ingress had none; CLI not running).',
        };
      }
      case 'scan':
      case 'rescan':
        return this.scanRestart();
      case 'release':
        return this.releaseDevices();
      case 'connect_all':
      case 'disconnect_all': {
        if (!gatewayBleOrchestrationDisabled()) {
          const op = action === 'connect_all' ? 'connect' : 'disconnect';
          const espFirst = await this.tryEspIngressLifecycleAction(op);
          if (espFirst !== null) {
            return espFirst;
          }
          const profileRelay =
            op === 'connect'
              ? await this.tryFleetProfileLifecycleRelay('connect')
              : await this.tryFleetProfileLifecycleRelay('disconnect');
          if (profileRelay !== null) {
            return profileRelay;
          }
        }
        // Forwarded to CLI IPC as broadcast actions; CLI fans out per-device.
        return this.sendCLIBroadcast(action);
      }
      case 'pair_mode':
        return {
          success: false,
          message:
            'Pair mode requires manual hotswap CLI. Use: python hotswap/hotswap.py pair --device <MAC>',
        };
      default:
        return { success: false, message: `Unknown global action: ${action}` };
    }
  }

  private async executeDevice(
    action: string,
    deviceId: string | undefined,
    params: Record<string, unknown> | undefined,
  ): Promise<CommandResult> {
    if (!deviceId) {
      return { success: false, message: `${action} requires deviceId` };
    }
    if (
      !gatewayBleOrchestrationDisabled() &&
      (action === 'start' || action === 'stop')
    ) {
      const snap = this.getIngressSnapshot?.() ?? [];
      const row = snap.find((d) => d.deviceId.toLowerCase() === deviceId.toLowerCase());
      if (row?.source === 'esp32' && row.moduleId) {
        return this.relayEspSingleStream(row, action as 'start' | 'stop');
      }
    }
    if (action === 'bipolar.toggle') {
      // Resolve enabled flag locally if the dashboard sends one; otherwise
      // leave to DSP to flip the boolean.
      const enabled = params?.enabled;
      const label = this.resolveDspPipelineLabel(deviceId);
      try {
        const resp = await this.postDsp(`/api/bipolar/${encodeURIComponent(label)}`, {
          enabled: typeof enabled === 'boolean' ? enabled : true,
        });
        return { success: !!resp.ok, message: resp.message };
      } catch (err) {
        return {
          success: false,
          message: `bipolar relay failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    if (action === 'validate') {
      // Future: drive impedance/SDK validation via CLI. For now ack stub.
      return this.sendDeviceCommand('impedance', deviceId);
    }
    return this.sendDeviceCommand(action, deviceId);
  }

  private async executeSession(
    action: string,
    params: Record<string, unknown> | undefined,
  ): Promise<CommandResult> {
    if (action === 'start') {
      try {
        const resp = await this.postDsp('/api/session/start', params ?? {});
        return { success: !!resp.ok, message: resp.message };
      } catch (err) {
        return {
          success: false,
          message: `session.start relay failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    if (action === 'stop') {
      try {
        const resp = await this.postDsp('/api/session/stop', {});
        return { success: !!resp.ok, message: resp.message };
      } catch (err) {
        return {
          success: false,
          message: `session.stop relay failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    return { success: false, message: `Unknown session action: ${action}` };
  }

  private async executeCalibration(
    action: string,
    deviceId: string | undefined,
  ): Promise<CommandResult> {
    if (action !== 'start') {
      return { success: false, message: `Unknown calibration action: ${action}` };
    }
    if (!deviceId) {
      return { success: false, message: 'calibration.start requires deviceId' };
    }
    try {
      const resp = await this.postDsp('/api/calibration/start', { deviceId });
      return { success: !!resp.ok, message: resp.message };
    } catch (err) {
      return {
        success: false,
        message: `calibration relay failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private async executeSystem(action: string): Promise<CommandResult> {
    if (action === 'reboot') {
      return {
        success: false,
        message: 'system.reboot is started asynchronously by the gateway (see system.reboot.status.v1).',
      };
    }
    return { success: false, message: `Unknown system action: ${action}` };
  }

  /** G-D D-7: DSP control HTTP from orchestration code. */
  async relayDspPost(
    path: string,
    body: Record<string, unknown> = {},
  ): Promise<CommandResult> {
    try {
      const r = await this.postDsp(path, body);
      return { success: r.ok, message: r.message };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** G-D D-7: CLI IPC broadcast actions (`disconnect_all`, `ble_rescan`, …). */
  async relayCliBroadcast(action: string): Promise<CommandResult> {
    return this.sendCLIBroadcast(action);
  }

  // --- DSP HTTP relay -----------------------------------------------------

  /** Map dashboard MAC (or numeric lab slot) to DSP pipeline label (`1`…`12`). */
  private resolveDspPipelineLabel(deviceId: string): string {
    const lower = deviceId.toLowerCase();
    const entry = DEVICE_REGISTRY[lower];
    if (entry?.color) return String(entry.color);
    if (/^\d{1,2}$/.test(deviceId)) return deviceId;
    return deviceId;
  }

  private async postDsp(
    path: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; message: string; data?: unknown }> {
    const url = `${DSP_CONTROL_URL}${path}`;
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      throw new Error(
        `unable to reach DSP control server at ${url}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    let data: unknown = null;
    try {
      data = await resp.json();
    } catch {
      /* not JSON */
    }
    const dataObj = (data ?? {}) as Record<string, unknown>;
    if (!resp.ok) {
      const msg = (dataObj.error as string) || `DSP HTTP ${resp.status}`;
      return { ok: false, message: msg, data };
    }
    const messageParts: string[] = [];
    if (typeof dataObj.session_path === 'string') messageParts.push(dataObj.session_path);
    if (typeof dataObj.deviceId === 'string') messageParts.push(`device=${dataObj.deviceId}`);
    if (typeof dataObj.bipolar === 'boolean') messageParts.push(`bipolar=${dataObj.bipolar}`);
    if (typeof dataObj.duration_sec === 'number') messageParts.push(`${dataObj.duration_sec}s`);
    return {
      ok: true,
      message: messageParts.length ? `OK ${messageParts.join(' ')}` : `OK ${path}`,
      data,
    };
  }

  private getCLIPid(): number | null {
    if (!existsSync(PID_FILE)) return null;
    try {
      const data = JSON.parse(readFileSync(PID_FILE, 'utf-8')) as { pid: number };
      try {
        process.kill(data.pid, 0);
        return data.pid;
      } catch {
        return null;
      }
    } catch {
      return null;
    }
  }

  private startCLI(): CommandResult {
    const existingPid = this.getCLIPid();
    if (existingPid) {
      return { success: false, message: `CLI already running (PID ${existingPid})` };
    }

    console.log('[Command] Starting CLI: node tsx/cli.mjs src/core/index.ts --auto --max-devices 12 --duration 999999');
    this.cliProc = spawn(process.execPath, [TSX_CLI, 'src/core/index.ts', '--auto', '--max-devices', '12', '--duration', '999999'], {
      cwd: CLI_ROOT,
      detached: false,
      windowsHide: false,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });

    this.cliProc.on('message', (msg: unknown) => {
      if (msg && typeof msg === 'object') {
        const m = msg as { type?: string; id?: string; success?: boolean; message?: string };
        if (m.type === 'ack' && m.id) {
          const pending = this.pendingCommands.get(m.id);
          if (pending) {
            clearTimeout(pending.timeout);
            this.pendingCommands.delete(m.id);
            pending.resolve({ success: !!m.success, message: m.message || '' });
          }
        }
      }
    });

    this.cliProc.on('exit', (code) => {
      console.log(`[Command] CLI exited with code ${code}`);
      for (const [id, pending] of this.pendingCommands) {
        clearTimeout(pending.timeout);
        pending.resolve({ success: false, message: 'CLI process exited' });
        this.pendingCommands.delete(id);
      }
      this.cliProc = undefined;
    });

    this.cliProc.on('error', (err) => {
      console.error('[Command] CLI spawn error:', err);
    });

    return { success: true, message: 'CLI started. Devices will appear automatically.' };
  }

  private stopCLI(): CommandResult {
    const pid = this.getCLIPid();
    if (!pid) {
      return { success: false, message: 'CLI is not running' };
    }

    console.log(`[Command] Stopping CLI (PID ${pid})...`);
    try {
      execSync(`taskkill /PID ${pid} /T`, { timeout: 5000 });
      return { success: true, message: 'CLI stopped gracefully.' };
    } catch (err) {
      console.error('[Command] Graceful stop failed, forcing...', err);
      try {
        execSync(`taskkill /F /PID ${pid} /T`, { timeout: 3000 });
        return { success: true, message: 'CLI force-stopped.' };
      } catch (forceErr) {
        return { success: false, message: `Failed to stop CLI: ${forceErr}` };
      }
    }
  }

  private async scanRestart(): Promise<CommandResult> {
    if (gatewayBleOrchestrationDisabled()) {
      return {
        success: true,
        message: 'Scan skipped (GATEWAY_SKIP_LSL — no BLE orchestration).',
      };
    }
    if (!gatewayScanUsesCli()) {
      if (this.cliProc && !this.cliProc.killed) {
        return this.sendCLIBroadcast('ble_rescan');
      }
      return {
        success: true,
        message:
          'Scan ignored (ESP-primary: no Windows CLI). Use ESP32 discovery; launch with -WithCli if Scan must drive Windows BLE.',
      };
    }
    const pid = this.getCLIPid();
    if (pid) {
      console.log('[Command] Restarting CLI for fresh BLE scan...');
      this.stopCLI();
      await new Promise((r) => setTimeout(r, 3000));
    }
    return this.startCLI();
  }

  private releaseDevices(): CommandResult {
    const pid = this.getCLIPid();
    if (pid) {
      this.stopCLI();
    }

    if (gatewayBleOrchestrationDisabled()) {
      return {
        success: true,
        message: 'BLE release skipped (GATEWAY_SKIP_LSL — no local BLE orchestration).',
      };
    }

    console.log('[Command] Running release...');
    try {
      execSync('npx tsx src/core/index.ts --release', {
        cwd: CLI_ROOT,
        timeout: 30000,
        encoding: 'utf-8',
      });
      return { success: true, message: 'Devices released.' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, message: `Release failed: ${msg}` };
    }
  }

  private sendDeviceCommand(action: string, deviceId: string): Promise<CommandResult> {
    return new Promise((resolve) => {
      if (!this.cliProc || this.cliProc.killed) {
        resolve({ success: false, message: 'CLI not running' });
        return;
      }

      const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const timeout = setTimeout(() => {
        this.pendingCommands.delete(id);
        resolve({ success: false, message: 'Command timeout (CLI did not respond)' });
      }, 15000);

      this.pendingCommands.set(id, { resolve, timeout });
      this.cliProc.send({ id, action, deviceId });
    });
  }

  /**
   * Fan-out helper for `connect_all` / `disconnect_all`. The CLI does not yet
   * accept these as first-class actions; we send the broadcast verbatim and
   * rely on the CLI ipc-router to handle (or warn). If the CLI is not running
   * we surface a soft error so the dashboard pill flips to amber, not red.
   */
  private sendCLIBroadcast(action: string): Promise<CommandResult> {
    if (gatewayBleOrchestrationDisabled()) {
      return Promise.resolve({
        success: true,
        message: `${action}: skipped (GATEWAY_SKIP_LSL — no BLE IPC).`,
      });
    }
    return new Promise((resolve) => {
      if (!this.cliProc || this.cliProc.killed) {
        resolve({ success: false, message: `CLI not running for ${action}` });
        return;
      }
      const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const timeoutMs =
        action === 'connect_all' || action === 'disconnect_all' ? 120_000 : 15_000;
      const timeout = setTimeout(() => {
        this.pendingCommands.delete(id);
        resolve({ success: false, message: `Command timeout (${action})` });
      }, timeoutMs);
      this.pendingCommands.set(id, { resolve, timeout });
      this.cliProc.send({ id, action });
    });
  }

  /**
   * When headsets are on the ESP32 path (`source === 'esp32'`), Start/Stop ALL
   * must hit each bridge HTTP `/command` — Windows CLI `start_all` only sees
   * up to `--max-devices` BLE slots and does not own ESP-linked MACs.
   *
   * @returns `null` = no matching ESP rows → caller falls back to CLI behaviour.
   */
  private async tryEspIngressStreamAction(
    op: 'start' | 'stop',
  ): Promise<CommandResult | null> {
    const snap = this.getIngressSnapshot?.() ?? [];
    const want = snap.filter((d) => {
      if (d.source !== 'esp32' || !d.moduleId) return false;
      if (op === 'start') return d.connectionState === 'connected';
      return d.connectionState === 'streaming';
    });
    if (want.length === 0) {
      return null;
    }

    let ports: Map<string, number>;
    try {
      ports = await this.fetchFleetModuleControlPorts();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        message: `ESP start/stop: fleet /health failed (${msg}). Is the orchestrator up?`,
      };
    }

    const cmdType = op === 'start' ? 'stream.start' : 'stream.stop';
    const parts: string[] = [];
    let allOk = true;
    for (const row of want) {
      const port = ports.get(row.moduleId!.trim().toLowerCase());
      if (port === undefined) {
        allOk = false;
        parts.push(`${row.deviceId}: no control port for module ${row.moduleId}`);
        continue;
      }
      try {
        const id = `gw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const resp = await fetch(`http://127.0.0.1:${port}/command`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, type: cmdType, deviceMac: row.deviceId }),
          signal: AbortSignal.timeout(12_000),
        });
        if (!resp.ok) {
          allOk = false;
          parts.push(`${row.deviceId}: HTTP ${resp.status}`);
        } else {
          parts.push(`${row.deviceId}: ${cmdType} ok`);
        }
      } catch (e) {
        allOk = false;
        parts.push(`${row.deviceId}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await new Promise<void>((r) => setTimeout(r, 200));
    }

    return { success: allOk, message: parts.join('; ') };
  }

  /**
   * ESP-aware lifecycle relay for `connect_all` / `disconnect_all`. The
   * Windows CLI IPC handler ignores ESP-bound MACs, so without this helper
   * the dashboard buttons could hit the CLI IPC timeout while the ESP fleet
   * actually owns the BLE link (see docs/research/cycle-audit-2026-05-04.md
   * RC3).
   *
   * For `connect`: target rows that are NOT yet bound to CLI and are
   * disconnected. The bridge's reconnect-allow-list is reset by the
   * `device.connect` POST itself.
   *
   * For `disconnect`: target rows where `source === 'esp32'` and the link
   * is up. The bridge issues `stream.stop` followed by `scan.start`.
   *
   * @returns `null` when no ESP rows match → caller falls back to CLI.
   */
  private async tryEspIngressLifecycleAction(
    op: 'connect' | 'disconnect',
  ): Promise<CommandResult | null> {
    const snap = this.getIngressSnapshot?.() ?? [];
    const want = snap.filter((d) => {
      if (d.source !== 'esp32' || !d.moduleId) return false;
      if (op === 'connect') {
        return d.connectionState === 'disconnected';
      }
      return d.connectionState !== 'disconnected';
    });
    if (want.length === 0) {
      return null;
    }

    let ports: Map<string, number>;
    try {
      ports = await this.fetchFleetModuleControlPorts();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        message: `ESP ${op}_all: fleet /health failed (${msg}). Is the orchestrator up?`,
      };
    }

    const cmdType = op === 'connect' ? 'device.connect' : 'device.disconnect';
    const parts: string[] = [];
    let allOk = true;
    for (const row of want) {
      const port = ports.get(row.moduleId!.trim().toLowerCase());
      if (port === undefined) {
        allOk = false;
        parts.push(`${row.deviceId}: no control port for module ${row.moduleId}`);
        continue;
      }
      try {
        const id = `gw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const resp = await fetch(`http://127.0.0.1:${port}/command`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, type: cmdType, deviceMac: row.deviceId }),
          signal: AbortSignal.timeout(12_000),
        });
        if (!resp.ok) {
          allOk = false;
          parts.push(`${row.deviceId}: HTTP ${resp.status}`);
        } else {
          parts.push(`${row.deviceId}: ${cmdType} ok`);
        }
      } catch (e) {
        allOk = false;
        parts.push(`${row.deviceId}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await new Promise<void>((r) => setTimeout(r, 200));
    }

    return { success: allOk, message: parts.join('; ') };
  }

  private readEsp32ModulesProfileRows(): { id: string; targetMacs?: string }[] {
    const path = join(REPO_ROOT, 'var', 'temp', 'esp32-modules.json');
    if (!existsSync(path)) {
      return [];
    }
    try {
      const raw: unknown = JSON.parse(readFileSync(path, 'utf-8'));
      if (!Array.isArray(raw)) {
        return [];
      }
      const out: { id: string; targetMacs?: string }[] = [];
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        if (typeof o.id !== 'string') continue;
        out.push({
          id: o.id.trim(),
          targetMacs: typeof o.targetMacs === 'string' ? o.targetMacs : undefined,
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  private parseEsp32TargetMacList(csv: string | undefined): string[] {
    if (!csv) return [];
    const re = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i;
    return csv
      .split(',')
      .map((m) => m.trim().toLowerCase())
      .filter((m) => re.test(m));
  }

  /**
   * Snapshot-only lifecycle relay misses cold dashboard clicks (no `esp32` rows
   * in Unifier yet) and lab stacks without merged bridge events. Uses the same
   * `targetMacs` list as the orchestrator profile.
   *
   * @returns `null` if the profile lists no MACs or fleet `/health` is
   * unreachable (caller falls back to CLI, e.g. `-NoEsp` audit stack).
   */
  private async tryFleetProfileLifecycleRelay(
    op: 'connect' | 'disconnect',
  ): Promise<CommandResult | null> {
    const rows = this.readEsp32ModulesProfileRows();
    const jobs: { moduleId: string; mac: string }[] = [];
    for (const r of rows) {
      const moduleId = r.id.trim().toLowerCase();
      if (!moduleId) continue;
      for (const mac of this.parseEsp32TargetMacList(r.targetMacs)) {
        jobs.push({ moduleId, mac });
      }
    }
    if (jobs.length === 0) {
      if (rows.length > 0) {
        const anyMac = rows.some((r) => this.parseEsp32TargetMacList(r.targetMacs).length > 0);
        if (!anyMac) {
          return {
            success: false,
            message:
              `ESP ${op}_all: var/temp/esp32-modules.json has modules but no targetMacs. Run merge-esp32-target-partition.ps1 or lab-cold-start with partition (see docs/devices/esp32-lab-headset-partition.json).`,
          };
        }
      }
      return null;
    }

    let ports: Map<string, number>;
    try {
      ports = await this.fetchFleetModuleControlPorts();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        message: `ESP ${op}_all: fleet /health unreachable (${msg}). Start the ESP orchestrator (System Status fleet.start or start-services), then retry.`,
      };
    }

    const cmdType = op === 'connect' ? 'device.connect' : 'device.disconnect';
    const parts: string[] = [];
    let allOk = true;
    for (const { moduleId, mac } of jobs) {
      const port = ports.get(moduleId);
      if (port === undefined) {
        allOk = false;
        parts.push(`${mac}: no bridge control port for module ${moduleId}`);
        continue;
      }
      try {
        const id = `gw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const body: Record<string, unknown> =
          op === 'disconnect'
            ? {
                id,
                type: cmdType,
                deviceMac: mac,
                payload: { autoReconnect: false },
              }
            : { id, type: cmdType, deviceMac: mac };
        const resp = await fetch(`http://127.0.0.1:${port}/command`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(12_000),
        });
        if (!resp.ok) {
          allOk = false;
          parts.push(`${mac}: HTTP ${resp.status}`);
        } else {
          parts.push(`${mac}: ${cmdType} ok`);
        }
      } catch (e) {
        allOk = false;
        parts.push(`${mac}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await new Promise<void>((r) => setTimeout(r, 200));
    }

    return { success: allOk, message: parts.join('; ') };
  }

  private async relayEspSingleStream(
    row: IngressDeviceRow,
    action: 'start' | 'stop',
  ): Promise<CommandResult> {
    const cmdType = action === 'start' ? 'stream.start' : 'stream.stop';
    if (action === 'start' && row.connectionState !== 'connected') {
      return {
        success: false,
        message: `ESP ${row.deviceId}: start expects connected (got ${row.connectionState})`,
      };
    }
    if (action === 'stop' && row.connectionState !== 'streaming') {
      return {
        success: false,
        message: `ESP ${row.deviceId}: stop expects streaming (got ${row.connectionState})`,
      };
    }
    try {
      const ports = await this.fetchFleetModuleControlPorts();
      const port = ports.get(row.moduleId!.trim().toLowerCase());
      if (port === undefined) {
        return { success: false, message: `No bridge control port for module ${row.moduleId}` };
      }
      const id = `gw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const resp = await fetch(`http://127.0.0.1:${port}/command`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, type: cmdType, deviceMac: row.deviceId }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) {
        return { success: false, message: `${row.deviceId}: ${cmdType} HTTP ${resp.status}` };
      }
      return { success: true, message: `${row.deviceId}: ${cmdType} accepted` };
    } catch (e) {
      return {
        success: false,
        message: `${row.deviceId}: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  }

  private fleetHttpBase(): string {
    const raw = process.env.GATEWAY_FLEET_CONTROL_URL?.trim();
    if (raw) return raw.replace(/\/+$/, '');
    return 'http://127.0.0.1:18888';
  }

  private async fetchFleetModuleControlPorts(): Promise<Map<string, number>> {
    const base = this.fleetHttpBase();
    const resp = await fetch(`${base}/health`, { signal: AbortSignal.timeout(4000) });
    if (!resp.ok) {
      throw new Error(`fleet GET /health → HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { modules?: { id: string; port: number }[] };
    const out = new Map<string, number>();
    for (const m of data.modules ?? []) {
      if (m?.id && typeof m.port === 'number') {
        out.set(String(m.id).trim().toLowerCase(), m.port);
      }
    }
    return out;
  }

  private async executeFleet(
    action: string,
    params?: Record<string, unknown>,
  ): Promise<CommandResult> {
    if (action === 'fleet.start') {
      const base = this.fleetHttpBase();
      try {
        const probe = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2500) });
        if (probe.ok) {
          const data = (await probe.json()) as { modules?: unknown[] };
          const n = Array.isArray(data.modules) ? data.modules.length : 0;
          if (n > 0) {
            return {
              success: true,
              message: `Fleet already running (${n} module(s) at ${base}/health). Launcher likely started ESP Fleet — no second orchestrator spawned.`,
            };
          }
        }
      } catch {
        /* proceed — fleet control not reachable */
      }

      const profile = join(REPO_ROOT, 'var', 'temp', 'esp32-modules.json');
      const resolveScript = join(REPO_ROOT, 'scripts', 'resolve-esp32-modules.ps1');
      const orch = join(REPO_ROOT, 'scripts', 'esp32-multi-bridge-orchestrator.ps1');
      if (!existsSync(orch)) {
        return { success: false, message: 'esp32-multi-bridge-orchestrator.ps1 not found in repo' };
      }
      if (!existsSync(profile)) {
        if (!existsSync(resolveScript)) {
          return { success: false, message: 'Missing esp32 profile; resolve-esp32-modules.ps1 not found' };
        }
        try {
          execSync(`pwsh -NoProfile -File "${resolveScript}"`, {
            cwd: REPO_ROOT,
            stdio: 'inherit',
          });
        } catch {
          return { success: false, message: 'resolve-esp32-modules.ps1 failed (USB/registry?)' };
        }
      }
      const bridgeDir = join(REPO_ROOT, 'apps', 'esp32-bridge');
      try {
        execSync('npm run build', { cwd: bridgeDir, stdio: 'inherit' });
      } catch {
        return { success: false, message: 'esp32-bridge build failed (npm run build)' };
      }
      const logDir = join(REPO_ROOT, 'var', 'logs', 'fleet');
      mkdirSync(logDir, { recursive: true });
      const child = spawn('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', orch], {
        cwd: REPO_ROOT,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return {
        success: true,
        message: `ESP fleet orchestrator started (pid=${child.pid ?? '?'}). Fleet: ${base}`,
      };
    }

    if (action === 'fleet.stop') {
      try {
        const base = this.fleetHttpBase();
        const resp = await fetch(`${base}/shutdown`, {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
        });
        const ok = resp.status === 200 || resp.status === 202;
        return {
          success: ok,
          message: ok ? 'Fleet shutdown accepted' : `fleet /shutdown HTTP ${resp.status}`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, message: `fleet.stop: ${msg}` };
      }
    }

    if (action === 'fleet.reboot_module') {
      const moduleId = typeof params?.moduleId === 'string' ? params.moduleId.trim() : '';
      if (!moduleId) {
        return { success: false, message: 'fleet.reboot_module requires params.moduleId (e.g. E1)' };
      }
      try {
        const ports = await this.fetchFleetModuleControlPorts();
        const port = ports.get(moduleId.toLowerCase());
        if (port === undefined) {
          const keys = [...ports.keys()].join(', ') || 'none';
          return {
            success: false,
            message: `Module '${moduleId}' not on fleet /health (have: ${keys})`,
          };
        }
        const resp = await fetch(`http://127.0.0.1:${port}/reboot`, {
          method: 'POST',
          signal: AbortSignal.timeout(8000),
        });
        const ok = resp.status === 200 || resp.status === 202;
        return {
          success: ok,
          message: ok ? `${moduleId}: bridge reboot pulse accepted` : `HTTP ${resp.status}`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, message: `fleet.reboot_module: ${msg}` };
      }
    }

    return { success: false, message: `Unknown fleet action: ${action}` };
  }
}
