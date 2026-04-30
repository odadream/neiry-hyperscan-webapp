#!/usr/bin/env python3
"""
LSL Bridge for Neiry EEG devices
Receives JSON data via stdin and pushes to LSL streams
"""

import sys
import json
import pylsl
import threading
import time
from collections import defaultdict

class LSLBridge:
    def __init__(self):
        self.outlets = {}
        self.lock = threading.Lock()
        self.last_activity = time.time()
        self.running = True
        
    def create_stream(self, device_id, device_name, channels, sample_rate, serial=None):
        """Create LSL outlet for a device"""
        with self.lock:
            if device_id in self.outlets:
                return
                
            stream_name = f"Neiry-{device_name}"
            info = pylsl.StreamInfo(
                stream_name,
                "EEG",
                len(channels),
                sample_rate,
                "float32",
                device_id
            )
            
            # Add channel labels and metadata
            desc = info.desc()
            chns = desc.append_child("channels")
            for ch in channels:
                ch_el = chns.append_child("channel")
                ch_el.append_child_value("label", ch)
                ch_el.append_child_value("unit", "microvolts")
                ch_el.append_child_value("type", "EEG")
            
            # Device metadata
            desc.append_child_value("manufacturer", "Neiry")
            desc.append_child_value("model", device_name)
            if serial:
                desc.append_child_value("serial_number", serial)
            
            # Scaling info
            scaling = desc.append_child("scaling")
            scaling.append_child_value("voltage_range", "2.4")
            scaling.append_child_value("gain", "16")
            scaling.append_child_value("reference_voltage", "8388607")
            
            outlet = pylsl.StreamOutlet(info)
            self.outlets[device_id] = {
                'outlet': outlet,
                'channels': channels,
                'name': stream_name,
                'created_at': time.time()
            }
            print(f"[LSL] Created stream: {stream_name} ({len(channels)}ch @ {sample_rate}Hz)", file=sys.stderr)
    
    def push_sample(self, device_id, samples, timestamp=None):
        """Push sample to LSL stream"""
        self.last_activity = time.time()
        
        with self.lock:
            if device_id not in self.outlets:
                return
            
            outlet_info = self.outlets[device_id]
            outlet = outlet_info['outlet']
            
            # samples is dict {channel: value}
            # Convert to array in channel order
            values = [samples.get(ch, 0.0) for ch in outlet_info['channels']]
            
            if timestamp:
                outlet.push_sample(values, timestamp)
            else:
                outlet.push_sample(values)

    def push_batch(self, device_id, samples_batch):
        """Push batch of samples to LSL stream."""
        self.last_activity = time.time()

        with self.lock:
            if device_id not in self.outlets:
                return

            outlet_info = self.outlets[device_id]
            outlet = outlet_info['outlet']
            channels = outlet_info['channels']

            for samples in samples_batch:
                values = [samples.get(ch, 0.0) for ch in channels]
                outlet.push_sample(values)
    
    def destroy_stream(self, device_id):
        """Destroy LSL outlet"""
        with self.lock:
            if device_id in self.outlets:
                del self.outlets[device_id]
                print(f"[LSL] Destroyed stream for {device_id}", file=sys.stderr)

    def get_stats(self):
        """Get bridge statistics"""
        with self.lock:
            return {
                'outlets': len(self.outlets),
                'uptime': time.time() - getattr(self, '_start_time', time.time()),
                'last_activity': time.time() - self.last_activity,
            }

def main():
    bridge = LSLBridge()
    bridge._start_time = time.time()
    
    print("[LSL Bridge] Ready", file=sys.stderr)
    
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
            
        try:
            msg = json.loads(line)
            cmd = msg.get('cmd')
            
            if cmd == 'create':
                bridge.create_stream(
                    msg['device_id'],
                    msg['device_name'],
                    msg['channels'],
                    msg['sample_rate'],
                    msg.get('serial')
                )
            elif cmd == 'push':
                bridge.push_sample(
                    msg['device_id'],
                    msg['samples'],
                    msg.get('timestamp')
                )
            elif cmd == 'push_batch':
                bridge.push_batch(
                    msg['device_id'],
                    msg.get('samples_batch', [])
                )
            elif cmd == 'destroy':
                bridge.destroy_stream(msg['device_id'])
            elif cmd == 'stats':
                stats = bridge.get_stats()
                print(json.dumps(stats), file=sys.stdout)
                sys.stdout.flush()
            elif cmd == 'exit':
                break
                
        except json.JSONDecodeError:
            print(f"[LSL Bridge] Invalid JSON: {line}", file=sys.stderr)
        except Exception as e:
            print(f"[LSL Bridge] Error: {e}", file=sys.stderr)
    
    print("[LSL Bridge] Exiting", file=sys.stderr)

if __name__ == '__main__':
    main()
