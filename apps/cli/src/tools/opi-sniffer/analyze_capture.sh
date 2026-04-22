#!/bin/bash
echo "=== ATT Write Commands in capture ==="
btmon -r /tmp/btmon_capture.pcap 2>&1 | grep -A5 "ATT Write Command"
echo ""
echo "=== Packets with handle 001C ==="
btmon -r /tmp/btmon_capture.pcap 2>&1 | grep -B2 -A5 "001C"
