"""Mock LSL EEG generator for testing DSP Engine.
Creates 3 synthetic EEG streams with known characteristics."""
import sys
import time
import math
import random
import numpy as np
from pylsl import StreamInfo, StreamOutlet

# Device configs matching dsp-engine/config.json
devices = [
    {"label": "4", "serial": "821654", "mac": "c0:33:3e:e4:e5:1c"},
    {"label": "5", "serial": "822222", "mac": "c1:b9:9b:4e:88:70"},
    {"label": "6", "serial": "822273", "mac": "d3:78:f1:2d:93:bd"},
]

FS = 250
CHANNELS = ['O1', 'T3', 'T4', 'O2']


def generate_eeg(alpha_power=1.0, noise_level=10.0, blink_prob=0.001, n_samples=250):
    """Generate 1 second of synthetic EEG.
    
    Args:
        alpha_power: strength of 10Hz alpha rhythm
        noise_level: baseline noise in µV
        blink_prob: probability of blink artifact per second
        n_samples: number of samples (should be FS)
    """
    t = np.arange(n_samples) / FS
    
    # Base noise (broadband)
    signal = np.random.randn(n_samples, 4) * noise_level
    
    # Add alpha rhythm (10 Hz) to occipital channels (O1, O2)
    alpha = alpha_power * np.sin(2 * np.pi * 10.0 * t)
    signal[:, 0] += alpha  # O1
    signal[:, 3] += alpha  # O2
    
    # Add theta (6 Hz) to temporal (T3, T4)
    theta = 0.5 * alpha_power * np.sin(2 * np.pi * 6.0 * t)
    signal[:, 1] += theta
    signal[:, 2] += theta
    
    # Random blink artifact
    if random.random() < blink_prob:
        blink_start = random.randint(20, n_samples - 40)
        blink_duration = random.randint(15, 40)
        blink_amp = random.uniform(80, 150)
        # Frontal channels get the blink
        for i in [0, 3]:  # O1, O2
            signal[blink_start:blink_start+blink_duration, i] += blink_amp
    
    # Occasional jaw clench (high freq burst on all channels)
    if random.random() < 0.0005:
        jaw_start = random.randint(50, n_samples - 50)
        jaw_duration = random.randint(50, 100)
        jaw_amp = random.uniform(30, 60)
        hf = jaw_amp * np.sin(2 * np.pi * 60.0 * t[jaw_start:jaw_start+jaw_duration])
        signal[jaw_start:jaw_start+jaw_duration, :] += hf[:, None]
    
    return signal.astype(np.float32)


def main():
    print("[MockLSL] Starting mock EEG streams...")
    print(f"[MockLSL] Devices: {[d['label'] for d in devices]}")
    print(f"[MockLSL] Sample rate: {FS} Hz, Channels: {CHANNELS}")
    
    outlets = []
    for dev in devices:
        stream_name = f"Neiry-{dev['mac']}"
        info = StreamInfo(
            name=stream_name,
            type="EEG",
            channel_count=4,
            nominal_srate=FS,
            channel_format="float32",
            source_id=dev['mac'],
        )
        # Add channel labels
        channels = info.desc().append_child("channels")
        for ch_name in CHANNELS:
            ch = channels.append_child("channel")
            ch.append_child_value("label", ch_name)
            ch.append_child_value("unit", "microvolts")
            ch.append_child_value("type", "EEG")
        
        outlet = StreamOutlet(info)
        outlets.append((dev, outlet))
        print(f"[MockLSL] Created outlet: {stream_name}")
    
    print("[MockLSL] Streaming... Press Ctrl+C to stop.")
    
    start_time = time.time()
    chunk_count = 0
    
    try:
        while True:
            for i, (dev, outlet) in enumerate(outlets):
                # Vary alpha power per device for distinguishable bandpower
                alpha = 0.5 + i * 0.5  # device 4: 0.5, 5: 1.0, 6: 1.5
                eeg = generate_eeg(alpha_power=alpha, noise_level=8.0)
                
                # Push entire chunk at once (much faster than sample-by-sample)
                outlet.push_chunk(eeg.tolist())
                
                chunk_count += 1
            
            # Sleep to maintain ~250 Hz per device
            time.sleep(0.05)
            
            elapsed = time.time() - start_time
            if int(elapsed) % 10 == 0:
                print(f"[MockLSL] Elapsed: {elapsed:.1f}s, chunks: {chunk_count}")
                
    except KeyboardInterrupt:
        print("\n[MockLSL] Stopped.")


if __name__ == "__main__":
    main()
