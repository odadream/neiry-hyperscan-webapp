#!/usr/bin/env python3
"""LSL Bridge — discovers Neiry EEG streams and forwards downsampled samples as JSON lines."""

import sys
import json
import time
import struct
from pylsl import StreamInlet, resolve_byprop

TARGET_RATE = 50  # Hz
INPUT_RATE = 250  # Hz
DECIMATION = INPUT_RATE // TARGET_RATE
BUFFER_SEC = 10
MAX_SAMPLES = TARGET_RATE * BUFFER_SEC


def discover_streams():
    """Find all EEG streams with name prefix 'Neiry'."""
    streams = resolve_byprop('type', 'EEG', timeout=2.0)
    results = []
    for info in streams:
        name = info.name()
        source_id = info.source_id() or name
        if 'Neiry' in name:
            results.append({
                'name': name,
                'source_id': source_id,
                'channel_count': info.channel_count(),
                'sample_rate': info.nominal_srate(),
            })
    return results


def run_inlet(stream_info):
    """Open an inlet and emit JSON lines."""
    from pylsl import StreamInlet, resolve_byprop
    # Re-resolve to get full info object
    streams = resolve_byprop('type', 'EEG', timeout=2.0)
    target = None
    for s in streams:
        if s.source_id() == stream_info['source_id'] or s.name() == stream_info['name']:
            target = s
            break
    if not target:
        print(json.dumps({'error': f"Stream {stream_info['name']} not found"}), flush=True)
        return

    inlet = StreamInlet(target)
    inlet.open_stream()
    time.sleep(0.5)

    # Get channel labels
    desc = target.desc()
    channels = []
    ch = desc.child('channels')
    if ch:
        ch = ch.child('channel')
        while ch:
            label = ch.child_value('label')
            channels.append(label or f'Ch{len(channels)+1}')
            ch = ch.next_sibling()
    if len(channels) != target.channel_count():
        channels = [f'Ch{i+1}' for i in range(target.channel_count())]

    # Send metadata
    print(json.dumps({
        'type': 'stream.meta',
        'source_id': stream_info['source_id'],
        'name': stream_info['name'],
        'channels': channels,
    }), flush=True)

    # Read and downsample
    batch = []
    while True:
        sample, timestamp = inlet.pull_sample(timeout=0.0)
        if sample is None:
            time.sleep(0.001)
            continue

        batch.append((timestamp, sample))
        if len(batch) >= DECIMATION:
            # Average the batch
            ts = batch[len(batch)//2][0]
            avg = [sum(s[i] for _, s in batch) / len(batch) for i in range(len(channels))]
            data = {channels[i]: avg[i] for i in range(len(channels))}
            print(json.dumps({
                'type': 'sample',
                'source_id': stream_info['source_id'],
                'timestamp': ts,
                'data': data,
            }), flush=True)
            batch = []


if __name__ == '__main__':
    command = sys.argv[1] if len(sys.argv) > 1 else 'discover'
    if command == 'discover':
        streams = discover_streams()
        print(json.dumps({'type': 'discover', 'streams': streams}), flush=True)
    elif command == 'stream':
        info = json.loads(sys.argv[2])
        run_inlet(info)
    else:
        print(json.dumps({'error': f'Unknown command: {command}'}), flush=True)
