"""OSC output sender for TD and Gateway."""
from pythonosc import udp_client
from typing import Dict, Optional
import json


class OSCSender:
    """Send bandpower, quality, and status via OSC."""
    
    def __init__(self, td_host: str = "127.0.0.1", td_port: int = 7002,
                 gateway_host: str = "127.0.0.1", gateway_port: int = 7003,
                 device_id_mode: str = "label"):
        self.td_client = udp_client.SimpleUDPClient(td_host, td_port)
        self.gateway_client = udp_client.SimpleUDPClient(gateway_host, gateway_port)
        self.device_id_mode = device_id_mode
    
    def _make_device_id(self, label: str, serial: str, mac: str) -> str:
        """Generate device ID for OSC path."""
        if self.device_id_mode == 'label':
            return label
        elif self.device_id_mode == 'serial':
            return serial
        elif self.device_id_mode == 'mac':
            return mac.replace(':', '').lower()[-6:]
        return label
    
    def send_bandpower(self, label: str, serial: str, mac: str, 
                       powers: Dict[str, float], timestamp: float = None):
        """Send bandpower to both TD and Gateway."""
        device_id = self._make_device_id(label, serial, mac)
        
        for band, value in powers.items():
            addr = f"/neiry/{device_id}/{band}"
            self.td_client.send_message(addr, float(value))
            self.gateway_client.send_message(addr, float(value))
    
    def send_quality(self, label: str, serial: str, mac: str,
                     qualities: Dict[str, str]):
        """Send quality scores."""
        device_id = self._make_device_id(label, serial, mac)
        
        for channel, quality in qualities.items():
            addr = f"/neiry/{device_id}/quality/{channel}"
            # OSC doesn't support strings well in all clients, send numeric code
            code = {'good': 2, 'fair': 1, 'bad': 0}.get(quality, -1)
            self.td_client.send_message(addr, code)
            self.gateway_client.send_message(addr, code)
    
    def send_status(self, label: str, serial: str, mac: str,
                    connected: bool = False, streaming: bool = False,
                    battery: float = None, packet_loss: float = None):
        """Send device status."""
        device_id = self._make_device_id(label, serial, mac)
        
        self.td_client.send_message(f"/neiry/status/{device_id}/connected", 1.0 if connected else 0.0)
        self.td_client.send_message(f"/neiry/status/{device_id}/streaming", 1.0 if streaming else 0.0)
        
        if battery is not None:
            self.td_client.send_message(f"/neiry/status/{device_id}/battery", float(battery))
        if packet_loss is not None:
            self.td_client.send_message(f"/neiry/status/{device_id}/packet_loss", float(packet_loss))
    
    def send_average_bandpower(self, all_powers: Dict[str, Dict[str, float]]):
        """Send average bandpower across all devices."""
        if not all_powers:
            return
        
        # Average across devices
        avg = {}
        for band in ['theta', 'alpha', 'beta', 'gamma']:
            values = [p.get(band, 0) for p in all_powers.values()]
            avg[band] = sum(values) / len(values) if values else 0
        
        for band, value in avg.items():
            self.td_client.send_message(f"/neiry/all/{band}", float(value))
            self.gateway_client.send_message(f"/neiry/all/{band}", float(value))
    
    def send_bipolar_bandpower(self, label: str, serial: str, mac: str,
                               derivation: str, powers: Dict[str, float]):
        """Send bipolar bandpower."""
        device_id = self._make_device_id(label, serial, mac)
        for band, value in powers.items():
            addr = f"/neiry/{device_id}/bipolar/{derivation}/{band}"
            self.td_client.send_message(addr, float(value))
