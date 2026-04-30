import WebSocket from 'ws';

const ws = new WebSocket('ws://localhost:8081');

ws.on('open', () => {
  console.log('[Sniff] Connected to gateway');
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data.toString());
    if (msg.type?.startsWith('device.')) {
      console.log(`[${msg.type}] ${msg.deviceId || ''}`, msg);
    } else if (msg.type === 'dsp.bandpower') {
      console.log(`[bandpower] ${msg.deviceId} θ=${msg.theta.toFixed(2)} α=${msg.alpha.toFixed(2)} β=${msg.beta.toFixed(2)} γ=${msg.gamma.toFixed(2)}`);
    } else if (msg.type === 'system.status') {
      console.log(`[system] modules=${JSON.stringify(msg.modules)}`);
    } else {
      console.log(`[${msg.type}]`, msg);
    }
  } catch {
    console.log('[raw]', data.toString().slice(0, 200));
  }
});

ws.on('error', (err) => {
  console.error('[Sniff] WS error:', err.message);
});

ws.on('close', () => {
  console.log('[Sniff] Disconnected');
  process.exit(0);
});

setTimeout(() => {
  console.log('[Sniff] 30s elapsed, closing...');
  ws.close();
}, 30000);
