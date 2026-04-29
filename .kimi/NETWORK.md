# Network Infrastructure — MikroTik hAP lite

> Lab network backbone device. Provides internet uplink via WiFi station mode and LAN connectivity for development hosts.
> Updated: 2026-04-25

## Network History

| Date | WAN Network | WAN IP | LAN IP | Notes |
|------|-------------|--------|--------|-------|
| 2026-04-25 | ICC_WiFi | 10.60.44.38/16 | 10.146.185.49 (PC via LAN) | Captive portal, auth pending |
| 2026-04-23 | Hotel_ZuL | 192.168.11.214/23 | 192.168.88.10 (PC via LAN) | Original config |

---

## D4: RouterBOARD 941-2nD (hAP lite)

### Hardware Specs

| Field | Value |
|-------|-------|
| model | RouterBOARD 941-2nD |
| board-name | hAP lite |
| serial-number | 6616054A6D07 |
| firmware-type | qca9531L |
| factory-software | 3.33 |
| current-firmware | 6.49.17 ✅ upgraded |
| architecture | smips |
| cpu | MIPS 24Kc V7.4 |
| cpu-count | 1 |
| cpu-frequency | 650 MHz |
| total-memory | 32.0 MiB |
| total-hdd-space | 16.0 MiB |
| wifi-chip | Atheros AR9300 |
| wifi-band | 2.4 GHz only (802.11b/g/n, single chain) |
| ethernet | 4× LAN 100 Mbps + 1× WAN 100 Mbps |
| usb | None |
| poe | None |

### Resource Limits (Critical for Configuration)

| Resource | Limit | Real-World Impact |
|----------|-------|-------------------|
| RAM 32 MB | **Severely constrained** | Max 10-15 firewall rules, no WireGuard, minimal VPN |
| Flash 16 MB | **No extra packages** | Cannot install User Manager, Dude, advanced tools |
| CPU 650 MHz | **Bottleneck** | NAT throughput ~90-100 Mbps max, CPU-bound at higher rates |
| WiFi single-chain | **No 5 GHz** | Real throughput ~50-70 Mbps, interference-sensitive |
| No USB | **No expansion** | No 4G modem, no external storage |

---

## Current RouterOS State

| Field | Value |
|-------|-------|
| version | 6.49.17 (stable) |
| build-time | Aug/07/2024 11:47:14 |
| uptime | ~1h after config |
| free-memory | ~7.3-7.5 MiB |
| free-hdd-space | 7.0 MiB |
| bad-blocks | 0% |
| cpu-load | 19-42% idle |
| password | omni56kpro |

### Installed Packages

| Package | Version | Status |
|---------|---------|--------|
| routeros-smips | 6.49.17 | active |
| system | 6.49.17 | active |
| wireless | 6.49.17 | active |
| dhcp | 6.49.17 | active |
| security | 6.49.17 | active |
| ppp | 6.49.17 | active |
| routing | 6.49.17 | active |
| mpls | 6.49.17 | **disabled** |
| hotspot | 6.49.17 | **disabled** |
| advanced-tools | 6.49.17 | active |
| ipv6 | 6.49.17 | **disabled** |

---

## Network Configuration

### WiFi (wlan1) — CURRENT: ICC_WiFi

| Field | Value |
|-------|-------|
| mode | station |
| ssid | ICC_WiFi |
| bssid | 04:18:D6:82:F2:E3 |
| frequency | 2462 MHz (channel 11) |
| band | 2ghz-onlyn |
| channel-width | 20mhz |
| security-profile | default (open/none) |
| tx-power | 18 dBm |
| signal-strength | -51 dBm |
| rx-rate | 144.4 Mbps |
| tx-rate | 1 Mbps |
| status | connected-to-ess |
| WAN IP | 10.60.44.38/16 (DHCP) |

### WiFi (wlan1) — PREVIOUS: Hotel_ZuL

| Field | Value |
|-------|-------|
| mode | station |
| ssid | Hotel_ZuL |
| bssid | 26:A4:3C:DF:04:53 |
| frequency | 2452 MHz (channel 9) |
| band | 2ghz-onlyn |
| channel-width | 20mhz |
| security-profile | default (open/none) |
| tx-power | 17 dBm |
| signal-strength | -60 to -61 dBm |
| rx-rate | 130 Mbps |
| tx-rate | 115.5 Mbps |
| status | connected-to-ess |
| WAN IP | 192.168.11.214/23 (DHCP) |

### IP Addresses

| Address | Interface | Role |
|---------|-----------|------|
| 192.168.88.1/24 | bridge | LAN gateway |
| 10.60.44.38/16 (DHCP) | wlan1 | WAN via ICC_WiFi |

**Previous:** 192.168.11.214/23 (DHCP) via Hotel_ZuL

### DHCP

| Server | Interface | Pool | Status |
|--------|-----------|------|--------|
| defconf | bridge | 192.168.88.10-254 | active |
| — | wlan1 | — | client (bound) |

### Routing

| DST-ADDRESS | Gateway | Status |
|-------------|---------|--------|
| 0.0.0.0/0 | 10.60.0.1 | active (via wlan1) |
| 192.168.88.0/24 | bridge | connected |
| 10.60.0.0/16 | wlan1 | connected |

**Previous (Hotel_ZuL):** Gateway 192.168.10.1, network 192.168.10.0/23

### Firewall

| Chain | Action | Condition | Comment |
|-------|--------|-----------|---------|
| input | accept | established,related,untracked | defconf |
| input | drop | invalid | defconf |
| input | accept | icmp | defconf |
| input | accept | dst=127.0.0.1 | defconf loopback |
| input | drop | in-interface-list=!LAN | defconf WAN block |
| forward | accept | ipsec-policy=in,ipsec | defconf |
| forward | accept | ipsec-policy=out,ipsec | defconf |
| forward | fasttrack | established,related | defconf |
| forward | accept | established,related,untracked | defconf |
| forward | drop | invalid | defconf |
| forward | drop | new, !dstnat, in-interface-list=WAN | defconf |
| srcnat | masquerade | out-interface-list=WAN | defconf NAT |
| srcnat | masquerade | out-interface=wlan1 | NAT |

### Interface Lists

| List | Members |
|------|---------|
| LAN | bridge |
| WAN | ether1, wlan1 |

### Bridge

| Field | Value |
|-------|-------|
| name | bridge |
| protocol-mode | none |
| fast-forward | yes |
| ports | ether2, ether3, ether4 |

---

## SSH Access Configuration

### Problem: OpenSSH 8.8+ Deprecated ssh-rsa

RouterOS 6.x SSH server uses `ssh-rsa` (SHA1) which modern OpenSSH clients reject by default.

### Solution: SSH Client Config

File: `~/.ssh/config`

```
Host 192.168.88.1
    HostName 192.168.88.1
    User admin
    IdentityFile ~/.ssh/id_rsa_mikrotik
    PubkeyAcceptedKeyTypes +ssh-rsa
    HostKeyAlgorithms +ssh-rsa
    MACs hmac-sha1
    KexAlgorithms +diffie-hellman-group14-sha1
```

### SSH Keys on Router

| # | Type | User | Bits | Status |
|---|------|------|------|--------|
| 0 | RSA | admin | 2048 | imported |

### Key Files (Local)

| File | Purpose |
|------|---------|
| `~/.ssh/id_rsa_mikrotik` | Private key for MikroTik |
| `~/.ssh/id_rsa_mikrotik.pub` | Public key (uploaded to router) |
| `~/.ssh/config` | SSH client config with legacy algorithms |

---

## Access Methods

| Method | Port | Status | Notes |
|--------|------|--------|-------|
| SSH | 22 | working | Requires legacy algo config |
| Telnet | 23 | **disabled** | Disabled for security |
| Winbox | 8291 | open | MAC or IP connection |
| WebFig (HTTP) | 80 | **disabled** | Disabled for security |
| FTP | 21 | **disabled** | Disabled for security |

### Winbox Connection
- **IP:** 192.168.88.1
- **MAC:** E4:8D:8C:9A:9E:AE
- **User:** admin
- **Password:** omni56kpro

### SSH Connection
```bash
# With key (recommended)
ssh -i ~/.ssh/id_rsa_mikrotik admin@192.168.88.1

# With password
ssh admin@192.168.88.1
# Password: omni56kpro
```

---

## Quick WiFi Network Switch Guide

Switch the router to a different WiFi network (e.g., when moving to a new location).

### Known Networks

| Network | Type | Auth | Notes |
|---------|------|------|-------|
| ICC_WiFi | Open | None | Captive portal (SMS), 5GHz/2.4GHz, current |
| Hotel_ZuL | Open | None | Captive portal, 2.4GHz only, previous |

### Method 1: Via SSH (Fastest)

```bash
# Connect via SSH
ssh -i ~/.ssh/id_rsa_mikrotik admin@192.168.88.1

# Check current WiFi status
/interface wireless print

# Disconnect from current network
/interface wireless set wlan1 ssid="" mode=station

# Set new SSID (open network)
/interface wireless set wlan1 ssid="NewNetworkName" mode=station band=2ghz-onlyn channel-width=20mhz

# Wait for connection, then check status
/interface wireless monitor wlan1 once

# Check if IP obtained
/ip dhcp-client print

# If no IP after 30 seconds, try specific frequency
/interface wireless scan wlan1
# Note the frequency of your network, then:
/interface wireless set wlan1 frequency=2437
```

### Switch to ICC_WiFi (from Hotel_ZuL or other)

```bash
ssh -i ~/.ssh/id_rsa_mikrotik admin@192.168.88.1
/interface wireless set wlan1 ssid="ICC_WiFi" mode=station band=2ghz-onlyn channel-width=20mhz security-profile=default
/interface wireless monitor wlan1 once
/ip dhcp-client print
```

### Switch to Hotel_ZuL (from ICC_WiFi or other)

```bash
ssh -i ~/.ssh/id_rsa_mikrotik admin@192.168.88.1
/interface wireless set wlan1 ssid="Hotel_ZuL" mode=station band=2ghz-onlyn channel-width=20mhz frequency=2452 security-profile=default
/interface wireless monitor wlan1 once
/ip dhcp-client print
```

### Method 2: Via Winbox (GUI)

1. Open Winbox → Connect to `192.168.88.1` or MAC `E4:8D:8C:9A:9E:AE`
2. Login: `admin` / `omni56kpro`
3. Go to **Wireless** → Double-click **wlan1**
4. Change **SSID** to new network name
5. If network has password: set **Security Profile** (or create new)
6. Click **OK**
7. Check **Status** tab for connection

### Method 3: Via WebFig (if enabled)

1. Open browser → `http://192.168.88.1`
2. Login: `admin` / `omni56kpro`
3. Go to **WebFig** → **Wireless**
4. Edit wlan1 settings

### Troubleshooting WiFi Switch

| Problem | Solution |
|---------|----------|
| No connection | Check SSID spelling, case-sensitive |
| Wrong password | Create security profile: `/interface wireless security-profiles add name=new-profile mode=dynamic-keys authentication-types=wpa2-psk wpa2-pre-shared-key=YourPassword` then `/interface wireless set wlan1 security-profile=new-profile` |
| No IP obtained | Check if network uses DHCP; if static IP needed, configure manually |
| Weak signal | Try different frequency: `/interface wireless set wlan1 frequency=auto` or specific channel |
| Can't find network | Run scan: `/interface wireless scan wlan1 duration=10` |

### Common WiFi Commands

```bash
# Scan available networks
/interface wireless scan wlan1 duration=10

# Check registration (connection to AP)
/interface wireless registration-table print

# Monitor signal
/interface wireless monitor wlan1 once

# Reset to auto frequency
/interface wireless set wlan1 frequency=auto

# Check DHCP client status
/ip dhcp-client print detail

# Release and renew DHCP
/ip dhcp-client release [find interface=wlan1]
```

---

## Known Issues & Lessons Learned

### Issue 1: CPU 100% After Configuration Changes

**Symptom:** After removing wlan1 from bridge and adding firewall rules, CPU load spiked to 100%.

**Root Cause:** Likely broadcast storm or loop via ether4. The defconf firewall rule `drop all not coming from LAN` was hitting packets because wlan1 was not in WAN interface list initially.

**Resolution:** 
1. Add wlan1 to WAN interface list BEFORE removing from bridge
2. Disable RSTP (protocol-mode=none) for simple LAN
3. Ensure no physical loop between ports

### Issue 2: WiFi Station Mode Disconnects LAN Clients

**Symptom:** When wlan1 switched from ap-bridge to station, WiFi clients lost connection.

**Root Cause:** Single radio cannot be AP and station simultaneously.

**Resolution:** Ensure management host is connected via Ethernet (ether2-4) before switching mode.

### Issue 3: SSH Key Format

**Symptom:** `unable to import key (wrong format)` when importing ed25519 key.

**Root Cause:** RouterOS 6.x only supports RSA and DSA keys. Ed25519 requires RouterOS 7.x.

**Resolution:** Generate RSA 2048 key specifically for MikroTik.

### Issue 4: Empty SSID After Mode Switch

**Symptom:** After `set wlan1 mode=station ssid="Hotel_ZuL"`, SSID was empty.

**Root Cause:** Quote escaping issue in SSH command.

**Resolution:** Use single quotes or no quotes for SSID without spaces.

### Issue 5: Router Hangs on `/system backup save`

**Symptom:** Router becomes unresponsive during backup.

**Root Cause:** CPU overload during backup with active traffic on 32MB RAM device.

**Resolution:** Use `/export compact file=name` instead of `/system backup save`.

---

## Factory Reset Procedure (Official MikroTik)

### hAP lite Reset Button Functions

The reset button is located on the front panel, labeled **RES**. It is a small recessed button next to the microUSB power port. Use a pen, paperclip, or straightened pin to press it.

### LED Indicators on hAP lite

| LED | Color | Meaning |
|-----|-------|---------|
| PWR | Green | Power on |
| ACT / USR | Green | Activity / User LED. Used for reset indication |
| ETH1-4 | Green | Ethernet port link/activity |

### Reset Timing (Critical!)

| Hold Duration | LED Behavior | Action |
|---------------|--------------|--------|
| 0-3 sec | PWR on, ACT off | Normal boot |
| ~5 sec | ACT starts flashing | **RELEASE NOW = Reset config to defaults** |
| ~10 sec | ACT turns solid | Release = Enable CAPs mode |
| ~15 sec | ACT turns off | Release = Netinstall mode (reinstall RouterOS) |

### Correct Reset Steps

1. **Unplug power** (remove microUSB cable)
2. **Press and hold RES button** with a pen/paperclip
3. **Plug in power** while holding RES
4. **Wait until ACT LED starts flashing** (~5 seconds)
5. **Release RES button immediately**
6. **Wait 15-20 seconds** — ACT will flash twice = reset complete
7. Router reboots with factory defaults

### ⚠️ Common Mistakes

- **Holding too long** (>10 sec) enters CAPs or Netinstall mode
- **Not waiting for flash confirmation** — reset may not complete
- **Old firmware bug:** On ROS < 6.28, reset button may not work. Upgrade firmware first if possible.

### Default Credentials After Reset

| Field | Value |
|-------|-------|
| IP Address | 192.168.88.1 |
| Username | admin |
| Password | **omni56kpro** |
| WiFi SSID | MikroTik-XXXXXX (last 6 digits of WiFi MAC) |
| WiFi Password | **(none / open)** |

### First Connection Methods

| Method | Address | Notes |
|--------|---------|-------|
| Winbox (recommended) | MAC: E4:8D:8C:9A:9E:AE | Works even if IP is wrong |
| WebFig | http://192.168.88.1 | Browser-based |
| SSH | ssh admin@192.168.88.1 | Password: omni56kpro |

**Important:** Connect your PC to **ether2-4** (LAN ports), NOT ether1 (WAN). After reset, ether1 is configured as WAN.

---

## Post-Reset Configuration Plan

### Step 1: Initial Access
1. Reset to factory defaults using procedure above
2. Connect PC to ether2-4 via cable
3. Open Winbox → Neighbors tab → find by MAC
4. Login: admin / omni56kpro
5. Upload RSA public key via FTP or Winbox Files
6. Import key: `/user ssh-keys import public-key-file=id_rsa_mikrotik.pub user=admin`

### Step 2: SSH Client Setup (Local PC)
1. Ensure `~/.ssh/config` has MikroTik host entry with legacy algorithms
2. Test: `ssh 192.168.88.1 "/system identity print"`

### Step 3: Network Configuration
1. **WiFi station:** Set wlan1 mode=station, ssid=Hotel_ZuL, frequency=2452
2. **Add wlan1 to WAN list** BEFORE removing from bridge
3. **Remove wlan1 from bridge**
4. **DHCP client:** Add on wlan1 for WAN
5. **Bridge:** Create/set bridge for ether2-4 with protocol-mode=none
6. **IP:** Set 192.168.88.1/24 on bridge
7. **DHCP server:** Add on bridge for LAN (pool 192.168.88.100-200)
8. **DNS:** Set 8.8.8.8, 8.8.4.4, allow-remote-requests=yes
9. **NAT:** Add masquerade for wlan1
10. **Firewall:** Keep defconf rules, ensure wlan1 in WAN list

### Step 4: Optimization
1. Disable unused services: telnet, ftp, www, api, api-ssl
2. Disable unused packages: ipv6, hotspot, mpls (if not needed)
3. Set WiFi tx-power-mode=all-rates-fixed
4. Enable fast-forward on bridge
5. Set bridge protocol-mode=none (for simple LAN)

### Step 5: Verification
1. Ping 8.8.8.8 from router
2. Check DHCP leases on LAN
3. Verify internet from connected PC
4. Check CPU load < 30% at idle
5. Check free-memory > 6 MiB

---

## Connected Lab Devices

| Device | IP | MAC | Interface | Role | Status |
|--------|-----|-----|-----------|------|--------|
| PC-Admin (WiFi) | 10.60.43.231 | BC:17:B8:7A:E6:DA | wlan (Intel AX201) | Primary management host | ✅ ICC_WiFi |
| PC-Admin (LAN) | 10.146.185.49 | F0:2F:74:49:29:BE | ether4 | Primary management host | ✅ DHCP from router |
| OrangePi-BLE | 192.168.88.20 | 02:00:BB:C9:D7:1D | ether3 | BLE sniffer / Linux host | ✅ Static DHCP |

**Note:** When router WAN is on ICC_WiFi, LAN devices may receive IPs from 10.146.185.x range instead of 192.168.88.x depending on DHCP server configuration.

---

## Configuration Backup

| File | Location | Description |
|------|----------|-------------|
| `post-config.rsc` | Router: `/file` | Current running config export |
| `post-config.rsc` | PC: `C:\Users\daler\post-config.rsc` | Local backup copy |

### Router Files (after cleanup)

| File | Type | Purpose |
|------|------|---------|
| `post-config.rsc` | script | Current config backup |
| `id_rsa_mikrotik.pub` | ssh key | SSH public key for admin |
| `skins` | directory | Winbox skins (system) |

### Backup Commands

```bash
# Export config (RECOMMENDED - avoids CPU hang)
/export compact file=myconfig

# Download via SCP
scp admin@192.168.88.1:myconfig.rsc .

# AVOID on this device (causes CPU hang under load)
# /system backup save name=before-changes
```

---

## Commands Reference

```bash
# Check WiFi status
/interface wireless monitor wlan1 once

# Check registration (AP connection)
/interface wireless registration-table print

# Check DHCP client
/ip dhcp-client print

# Check routes
/ip route print

# Check CPU/memory
/system resource print

# Check firewall stats
/ip firewall filter print stats

# Scan WiFi networks
/interface wireless scan wlan1 duration=10

# Quick WiFi switch
/interface wireless set wlan1 ssid="NewNetwork" mode=station
```
