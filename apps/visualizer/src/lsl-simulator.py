"""
LSL Stream Simulator — creates fake EEG streams for pipeline testing.
Simulates 3 Neiry Headbands with realistic EEG-like data.
"""
import numpy as np
import pylsl
import time
import threading

def create_stream(person_id, name):
    """Create an LSL outlet simulating a Neiry Headband."""
    info = pylsl.StreamInfo(
        f"Neiry-{name}",
        "EEG",
        4,           # 4 channels: O1, T3, T4, O2
        250,         # 250 Hz
        "float32",
        f"neiry-sim-{person_id}"
    )
    desc = info.desc()
    chns = desc.append_child("channels")
    for ch in ["O1", "T3", "T4", "O2"]:
        ch_el = chns.append_child("channel")
        ch_el.append_child_value("label", ch)
        ch_el.append_child_value("unit", "microvolts")
        ch_el.append_child_value("type", "EEG")
    
    outlet = pylsl.StreamOutlet(info)
    print(f"[SIM] Created stream: Neiry-{name} (4ch @ 250Hz)")
    return outlet

def generate_eeg_sample(t, person_id):
    """Generate realistic EEG-like sample with band-specific activity."""
    # Base frequencies per person (to create different "brain states")
    base_freqs = [6.0, 10.0, 14.0]  # theta, alpha, beta dominant
    base = base_freqs[person_id % 3]
    
    # Add some noise and harmonics
    sample = []
    for ch in range(4):
        # Main oscillation
        val = 50.0 * np.sin(2 * np.pi * base * t + ch * 0.5)
        # Higher frequency component
        val += 20.0 * np.sin(2 * np.pi * base * 2.5 * t + ch * 1.2)
        # Noise
        val += 15.0 * np.random.randn()
        sample.append(val)
    return sample

def stream_person(person_id, name, duration_sec=300):
    """Stream EEG data for one person."""
    outlet = create_stream(person_id, name)
    
    fs = 250
    start_time = time.time()
    sample_idx = 0
    
    print(f"[SIM] Person {person_id} streaming for {duration_sec}s...")
    
    while time.time() - start_time < duration_sec:
        t = sample_idx / fs
        sample = generate_eeg_sample(t, person_id)
        outlet.push_sample(sample)
        sample_idx += 1
        
        # Maintain real-time rate
        expected_time = start_time + sample_idx / fs
        sleep_time = expected_time - time.time()
        if sleep_time > 0:
            time.sleep(sleep_time)
        elif sleep_time < -0.1:
            # Falling behind, skip some samples
            skip = int(-sleep_time * fs)
            sample_idx += skip
    
    print(f"[SIM] Person {person_id} finished.")

if __name__ == "__main__":
    print("[SIM] Starting LSL EEG Simulator...")
    print("[SIM] Creating 3 simulated Neiry Headbands")
    
    # Start 3 threads, one per person
    threads = []
    for i, name in enumerate(["Person-A", "Person-B", "Person-C"]):
        t = threading.Thread(target=stream_person, args=(i, name, 300))
        t.daemon = True
        t.start()
        threads.append(t)
        time.sleep(0.5)  # stagger starts
    
    print("[SIM] All 3 streams active. Press Ctrl+C to stop.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\n[SIM] Stopping.")
