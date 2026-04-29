import asyncio
import json
import random
import math
import websockets

async def demo_data_generator():
    """Generate simulated EEG band powers and sync data."""
    print("[DEMO] Starting simulated data generator...")
    print("[DEMO] Connecting to ws://localhost:8080")
    
    try:
        async with websockets.connect("ws://localhost:8080") as ws:
            t = 0
            while True:
                t += 0.1
                
                # Simulate 3 people's band powers with different rhythms
                for person in range(3):
                    offset = person * 2.0
                    
                    # Theta: slow oscillation
                    theta = 0.3 + 0.3 * math.sin(t * 0.5 + offset)
                    # Alpha: medium, person 2 has higher alpha
                    alpha = 0.3 + 0.25 * math.sin(t * 0.8 + offset + 1) + (0.15 if person == 1 else 0)
                    # Beta: faster
                    beta = 0.2 + 0.2 * math.sin(t * 1.3 + offset + 2)
                    # Gamma: fastest, low amplitude
                    gamma = 0.1 + 0.15 * math.sin(t * 2.0 + offset + 3)
                    
                    for band, val in [('theta', theta), ('alpha', alpha), ('beta', beta), ('gamma', gamma)]:
                        msg = json.dumps({
                            "address": f"/neiry/p{person}/{band}",
                            "args": [max(0, min(1, val))]
                        })
                        await ws.send(msg)
                
                # Simulate sync between pairs
                sync_01 = 0.3 + 0.4 * math.sin(t * 0.4)  # P1-P2
                sync_02 = 0.2 + 0.3 * math.sin(t * 0.6 + 1)  # P1-P3
                sync_12 = 0.25 + 0.35 * math.sin(t * 0.5 + 2)  # P2-P3
                
                for pair, val in [('p0_p1', sync_01), ('p0_p2', sync_02), ('p1_p2', sync_12)]:
                    msg = json.dumps({
                        "address": f"/neiry/sync/{pair}/wpli/alpha",
                        "args": [max(0, min(1, val))]
                    })
                    await ws.send(msg)
                
                await asyncio.sleep(0.1)
    except Exception as e:
        print(f"[DEMO] Error: {e}")

asyncio.run(demo_data_generator())
