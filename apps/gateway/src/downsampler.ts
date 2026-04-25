// Decimates 250 Hz EEG stream to ~50 Hz by averaging every N samples.

export interface EEGSample {
  timestamp: number;
  channels: Record<string, number>;
}

export class Downsampler {
  private buffer: EEGSample[] = [];
  private readonly factor: number;

  constructor(inputRate: number, targetRate: number) {
    this.factor = Math.round(inputRate / targetRate);
  }

  push(sample: EEGSample): EEGSample | null {
    this.buffer.push(sample);
    if (this.buffer.length < this.factor) return null;

    const batch = this.buffer.splice(0, this.factor);
    const channelNames = Object.keys(batch[0].channels);
    const averaged: Record<string, number> = {};

    for (const ch of channelNames) {
      const sum = batch.reduce((acc, s) => acc + s.channels[ch], 0);
      averaged[ch] = sum / batch.length;
    }

    return {
      timestamp: batch[Math.floor(batch.length / 2)].timestamp,
      channels: averaged,
    };
  }

  flush(): EEGSample | null {
    if (this.buffer.length === 0) return null;
    const batch = this.buffer.splice(0, this.buffer.length);
    const channelNames = Object.keys(batch[0].channels);
    const averaged: Record<string, number> = {};
    for (const ch of channelNames) {
      const sum = batch.reduce((acc, s) => acc + s.channels[ch], 0);
      averaged[ch] = sum / batch.length;
    }
    return { timestamp: batch[batch.length - 1].timestamp, channels: averaged };
  }
}
