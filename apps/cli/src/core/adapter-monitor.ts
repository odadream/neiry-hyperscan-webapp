// Adapter Monitor — periodically checks Bluetooth adapter health via HotSwap

import { HotSwapWrapper } from './hotswap-wrapper.js';
import { Logger } from './logger.js';

const MONITOR_INTERVAL_MS = 30000; // Check every 30 seconds

export class AdapterMonitor {
  private hotswap: HotSwapWrapper;
  private logger: Logger;
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(logger: Logger) {
    this.hotswap = new HotSwapWrapper();
    this.logger = logger;
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    this.logger.info('adapter', 'Adapter monitor started');

    // Run first check immediately
    void this.checkAdapters();

    this.timer = setInterval(() => {
      void this.checkAdapters();
    }, MONITOR_INTERVAL_MS);
  }

  stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.logger.info('adapter', 'Adapter monitor stopped');
  }

  private async checkAdapters(): Promise<void> {
    try {
      const status = await this.hotswap.status();

      if (status.adapters.length === 0) {
        this.logger.warn('adapter', 'No adapters found in HotSwap registry');
        return;
      }

      for (const adapter of status.adapters) {
        if (adapter.status === 'error' || adapter.status === 'offline') {
          this.logger.error('adapter', `Adapter ${adapter.name} (${adapter.chip}) is ${adapter.status}`, {
            adapter: adapter.name,
            chip: adapter.chip,
            host: adapter.host,
          });
        } else if (adapter.status === 'busy') {
          this.logger.info('adapter', `Adapter ${adapter.name} is busy`, {
            adapter: adapter.name,
            deviceCount: status.devices.filter(d => d.adapter === adapter.name).length,
          });
        } else {
          this.logger.debug('adapter', `Adapter ${adapter.name} is ${adapter.status}`, {
            adapter: adapter.name,
            mac: adapter.mac,
          });
        }
      }

      // Check if all adapters are down
      const workingAdapters = status.adapters.filter(a => a.status === 'ok' || a.status === 'busy');
      if (workingAdapters.length === 0) {
        this.logger.error('adapter', 'ALL ADAPTERS ARE DOWN — collection will fail', {
          total: status.adapters.length,
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.error('adapter', `HotSwap check failed: ${msg}`);
    }
  }

  async getWorkingAdapters(): Promise<string[]> {
    try {
      const status = await this.hotswap.status();
      return status.adapters
        .filter(a => a.status === 'ok' || a.status === 'busy')
        .map(a => a.name);
    } catch (e) {
      return [];
    }
  }
}
