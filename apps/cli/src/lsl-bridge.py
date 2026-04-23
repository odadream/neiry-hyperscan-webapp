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
        
    def create_stream(self, device_id, device_name, channels, sample_rate):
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
            
            # Add channel labels
            desc = info.desc()
            chns = desc.append_child("channels")
            for ch in channels:
                ch_el = chns.append_child("channel")
                ch_el.append_child_value("label", ch)
                ch_el.append_child_value("unit", "microvolts")
                ch_el.append_child_value("type", "EEG")
            
            desc.append_child_value("manufacturer", "Neiry")
            desc.append_child_value("model", device_name)
            
            outlet = pylsl.StreamOutlet(info)
            self.outlets[device_id] = {
                'outlet': outlet,
                'channels': channels,
                'name': stream_name
            }
            print(f"[LSL] Created stream: {stream_name} ({len(channels)}ch @ {sample_rate}Hz)", file=sys.stderr)
    
    def push_sample(self, device_id, samples, timestamp=None):
        """Push sample to LSL stream"""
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
    
    def destroy_stream(self, device_id):
        """Destroy LSL outlet"""
        with self.lock:
            if device_id in self.outlets:
                del self.outlets[device_id]
                print(f"[LSL] Destroyed stream for {device_id}", file=sys.stderr)

def main():
    bridge = LSLBridge()
    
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
                    msg['sample_rate']
                )
            elif cmd == 'push':
                bridge.push_sample(
                    msg['device_id'],
                    msg['samples'],
                    msg.get('timestamp')
                )
            elif cmd == 'destroy':
                bridge.destroy_stream(msg['device_id'])
            elif cmd == 'exit':
                break
                
        except json.JSONDecodeError:
            print(f"[LSL Bridge] Invalid JSON: {line}", file=sys.stderr)
        except Exception as e:
            print(f"[LSL Bridge] Error: {e}", file=sys.stderr)
    
    print("[LSL Bridge] Exiting", file=sys.stderr)

if __name__ == '__main__':
    main()
