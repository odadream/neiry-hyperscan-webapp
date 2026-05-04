import { useRef, useEffect, memo } from 'react';
import { useDeviceStore } from '@/stores/deviceStore';

interface Props {
  deviceId: string;
}

const COLORS: Record<string, string> = {
  O1: '#16a34a',  // green-600
  T3: '#2563eb',  // blue-600
  T4: '#9333ea',  // purple-600
  O2: '#ea580c',  // orange-600
  Ch1: '#16a34a',
  Ch2: '#2563eb',
  Ch3: '#9333ea',
  Ch4: '#ea580c',
};

const CANVAS_HEIGHT = 200;

export const EEGCanvas = memo(function EEGCanvas({ deviceId }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);
  const device = useDeviceStore((s) => s.getDevice(deviceId));
  const eegBuffersRef = useRef(device?.eegBuffers);

  useEffect(() => {
    eegBuffersRef.current = device?.eegBuffers;
  }, [device?.eegBuffers]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      const buffers = eegBuffersRef.current;
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const width = rect.width;
      const channels = buffers ? Object.keys(buffers).sort() : [];
      const height = Math.max(CANVAS_HEIGHT, channels.length * 50 + 20);

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, width, height);

      if (channels.length === 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Waiting for EEG data...', width / 2, height / 2);
        rafRef.current = requestAnimationFrame(draw);
        return;
      }

      // Grid
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 0.5;
      for (let x = 0; x < width; x += 50) {
        ctx.beginPath();
        ctx.moveTo(x, 20);
        ctx.lineTo(x, height);
        ctx.stroke();
      }

      const chHeight = (height - 25) / channels.length;

      channels.forEach((ch, i) => {
        const buf = buffers![ch];
        if (!buf || buf.length < 2) return;

        const yBase = i * chHeight + chHeight / 2 + 22;
        const color = COLORS[ch] || '#64748b';

        // Label
        ctx.fillStyle = color;
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(ch, 5, yBase - chHeight / 2 + 10);

        // Baseline
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(30, yBase);
        ctx.lineTo(width, yBase);
        ctx.stroke();

        // Recent data for scaling
        const recent = buf.slice(-100);
        const maxAmp = Math.max(...recent.map((p) => Math.abs(p.value)), 5);
        const scale = (chHeight * 0.35) / maxAmp;

        // Waveform
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        const maxPoints = Math.min(buf.length, 500);
        const startIdx = Math.max(0, buf.length - maxPoints);
        const step = (width - 35) / maxPoints;

        for (let j = startIdx; j < buf.length; j++) {
          const x = 30 + (j - startIdx) * step;
          const y = yBase - buf[j].value * scale;
          if (j === startIdx) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Current value
        const last = buf[buf.length - 1].value;
        ctx.fillStyle = color;
        ctx.font = '9px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${last.toFixed(1)} uV`, width - 5, yBase - chHeight / 2 + 10);
      });

      rafRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [deviceId]);

  return (
    <div className="w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shadow-sm">
      <canvas ref={canvasRef} style={{ width: '100%', height: `${CANVAS_HEIGHT}px` }} />
    </div>
  );
});
