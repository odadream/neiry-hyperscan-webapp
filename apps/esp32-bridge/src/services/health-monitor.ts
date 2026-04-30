import { Logger } from '../logger.js';

export class HealthMonitor {
  private readonly logger = new Logger('health-monitor');
  private readonly startedAt = Date.now();
  private packets = 0;
  private lastPacketAt = 0;

  onPacket(): void {
    this.packets += 1;
    this.lastPacketAt = Date.now();
  }

  getStats(): { packets: number; silenceMs: number } {
    const silenceMs = this.lastPacketAt === 0 ? -1 : Date.now() - this.lastPacketAt;
    return { packets: this.packets, silenceMs };
  }

  report(discovered: number, connected: number): void {
    const uptimeSec = Math.round((Date.now() - this.startedAt) / 1000);
    const silenceMs = this.lastPacketAt === 0 ? -1 : Date.now() - this.lastPacketAt;

    this.logger.info('bridge-health', {
      uptimeSec,
      discovered,
      connected,
      packets: this.packets,
      silenceMs,
    });
  }
}
