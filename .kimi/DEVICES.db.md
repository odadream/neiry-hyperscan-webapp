# Device Database
# Format: compact table per device. Link SDK↔BLE records by serial/MAC.
# Updated: 2026-04-21

## D1: Headband S/N 822058
| Field | Value |
|-------|-------|
| serial | 822058 |
| name | Headband |
| type | Band (0) |
| sdk_ver | v2.0.40-3810ba818 |
| validated | 2026-04-21 |
| ble_macs | fc:e3:27:df:34:61, c0:33:3e:e4:e5:1c |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_bipolar | O1-T3, O2-T4 |
| ch_mono | O1, O2, T3, T4 |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| battery_pct | 65→64 |
| neiry_uuid | 7e400001-b5a3-f393-e0a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | PASS |
| ble_status | INTERMITTENT |
| health_score | 70 |
| notes | 0-services issue on c0:33 MAC. Powercycle fixes. |

## D2: Headband S/N 821654 (VALIDATED)
| Field | Value |
|-------|-------|
| serial | 821654 |
| name | Headband |
| type | Band (0) |
| sdk_ver | v2.0.40-3810ba818 |
| validated | 2026-04-21 |
| ble_macs | c0:33:3e:e4:e5:1c |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_bipolar | O1-T3, O2-T4 |
| ch_mono | O1, O2, T3, T4 (inferred) |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| battery_pct | 95% → 95% |
| neiry_uuid | 7e400001-b5a3-f393-e0a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | PASS |
| ble_status | PASS (3 services, streaming OK) |
| health_score | 95 (new device, high battery) |
| notes | Requires long-press button for pairing mode. Then standard SDK connect. 1025 samples/5s. |

## D3: (placeholder for BrainBit)
| Field | Value |
|-------|-------|
| serial | ? |
| name | BrainBit |
| type | BrainBit (6) |
| sdk_ver | ? |
| validated | ? |
| ble_macs | ? |
| eeg_hz | ? |
| mems_hz | ? |
| ppg_hz | ? |
| ch_bipolar | ? |
| ch_mono | ? |
| modes | ? |
| battery_pct | ? |
| neiry_uuid | 6e400001-b5a3-f393-e0a9-e50e24dcca9e |
| has_dis | ? |
| sdk_status | ? |
| ble_status | ? |
| health_score | ? |
| notes | Need device for validation. UUID diff from Neiry. |

## D4: RouterBOARD 941-2nD (hAP lite)
| Field | Value |
|-------|-------|
| serial | 6616054A6D07 |
| name | hAP lite |
| type | Router |
| routeros_ver | 6.49.17 |
| firmware | 6.49.17 ✅ |
| validated | 2026-04-23 |
| lan_ip | 192.168.88.1/24 |
| wan_ip | 192.168.11.214/23 (DHCP from Hotel_ZuL) |
| wifi_mac | E4:8D:8C:9A:9E:B1 |
| ethernet_mac | E4:8D:8C:9A:9E:AE |
| wifi_mode | station (connected to Hotel_ZuL) |
| wan_ssid | Hotel_ZuL |
| wan_bssid | 26:A4:3C:DF:04:53 |
| wan_signal | -61 dBm |
| cpu_load | 19% idle (optimized) |
| free_memory | ~6 MiB / 32 MiB |
| ssh_key | RSA 2048 (id_rsa_mikrotik) |
| ssh_algo | +ssh-rsa legacy required |
| services | SSH (22), Winbox (8291) enabled; Telnet/FTP/HTTP disabled |
| health_score | 60 |
| notes | Station mode configured. Connected to Hotel_ZuL. CPU 19% idle after optimization. RouterBOOT 6.49.17. Static DHCP: PC=192.168.88.10, OrangePi=192.168.88.20. See NETWORK.md for full details. |
