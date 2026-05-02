# Device Database
# Format: compact table per device. Link SDK↔BLE records by serial/MAC.
# Updated: 2026-04-25
#
# AGENT-NOTE: Единый источник правды для кода — packages/neiry-ble-core/src/devices.ts.
# Этот файл — человекочитаемая копия. При изменениях синхронизируйте ОБА.

## D1: Headband S/N 822058
| Field | Value |
|-------|-------|
| serial | 822058 |
| name | Headband |
| type | Band (0) |
| sdk_ver | v2.0.40-3810ba818 |
| validated | 2026-04-21 |
| ble_mac | fc:e3:27:df:34:61 |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_mono | O1, T3, T4, O2 |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| battery_pct | 65→1 (varies) |
| neiry_uuid | 7e400001-b534-f393-68a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | PASS |
| ble_status | PASS |
| health_score | 85 |
| notes | White. Most tested device. Stable baseline. |

## D2: Headband S/N 821654
| Field | Value |
|-------|-------|
| serial | 821654 |
| name | Headband |
| type | Band (0) |
| sdk_ver | v2.0.40-3810ba818 |
| validated | 2026-04-21 |
| ble_mac | c0:33:3e:e4:e5:1c |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_mono | O1, T3, T4, O2 |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| battery_pct | 95% |
| neiry_uuid | 7e400001-b534-f393-68a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | PASS |
| ble_status | PASS |
| health_score | 95 |
| notes | Black. High battery. Requires pairing mode for first connect. |

## D3: Headband S/N 822204
| Field | Value |
|-------|-------|
| serial | 822204 |
| name | Headband |
| type | Band (0) |
| sdk_ver | v2.0.40-3810ba818 |
| validated | 2026-04-23 |
| ble_mac | c1:ce:e2:e5:3b:a8 |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_mono | O1, T3, T4, O2 |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| battery_pct | 38-40% |
| neiry_uuid | 7e400001-b534-f393-68a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | PASS |
| ble_status | PASS |
| health_score | 90 |
| notes | New device. Health score 100/100. Failed 20-min test at 7 min due to 4% battery. |

## D4: Headband S/N 820976
| Field | Value |
|-------|-------|
| serial | 820976 |
| name | Headband |
| type | Band (0) |
| sdk_ver | v2.0.40-3810ba818 |
| validated | 2026-04-23 |
| ble_mac | c3:d3:02:0e:6a:a8 |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_mono | O1, T3, T4, O2 |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| battery_pct | 19% (needs charging) |
| neiry_uuid | 7e400001-b534-f393-68a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | PASS |
| ble_status | PASS |
| health_score | 80 |
| notes | Onboarded 2026-04-23. Fresh bonding. Saturated values on table (expected). |

## D5: RouterBOARD 941-2nD (hAP lite)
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
| wan_signal | -61 dBm |
| cpu_load | 19% idle (optimized) |
| free_memory | ~6 MiB / 32 MiB |
| ssh_key | RSA 2048 (id_rsa_mikrotik) |
| services | SSH (22), Winbox (8291) enabled; Telnet/FTP/HTTP disabled |
| health_score | 75 |
| notes | Lab network backbone. See NETWORK.md for full details. |

## D6: OrangePi Zero 3
| Field | Value |
|-------|-------|
| name | OrangePi Zero 3 |
| lan_ip | 192.168.88.20 |
| mac | 02:00:BB:C9:D7:1D |
| role | BLE sniffer / Linux host |
| ble_stack | bleak 3.0.1 |
| ssh | paramiko from Windows |
| status | ✅ Connected |
| notes | Static DHCP from MikroTik. Used for hotswap + btmon capture. |

## D7: Headband S/N 822096
| Field | Value |
|-------|-------|
| serial | 822096 |
| name | Headband |
| type | Band (0) |
| ble_mac | d3:a1:df:fd:ec:98 |
| eeg_hz | 250 |
| mems_hz | 250 |
| ppg_hz | 100 |
| ch_mono | O1, T3, T4, O2 |
| modes | Signal(1), Resist(0), Signal+Resist(2) |
| neiry_uuid | 7e400001-b534-f393-68a9-e50e24dcca95 |
| has_dis | NO |
| sdk_status | UNKNOWN |
| ble_status | UNKNOWN |
| health_score | UNKNOWN |
| notes | New device registered 2026-05-02. Not yet validated. |

---

*Updated: 2026-05-02*
