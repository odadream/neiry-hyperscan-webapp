#ifndef NEIRY_PROTOCOL_H
#define NEIRY_PROTOCOL_H

#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Command bytes sent to Headband Pro */
extern const uint8_t CMD_POWER_DOWN;
extern const uint8_t CMD_GO_IDLE;
extern const uint8_t CMD_START_SIGNAL;
extern const uint8_t SETTINGS_PACKET[];
extern const size_t SETTINGS_PACKET_LEN;

/* Serial protocol: command types */
typedef enum {
    CMD_SCAN_START,
    CMD_SCAN_STOP,
    CMD_DEVICE_CONNECT,
    CMD_DEVICE_DISCONNECT,
    CMD_STREAM_START,
    CMD_STREAM_STOP,
    CMD_PING,
    CMD_DIAG_SNAPSHOT,
    CMD_BOND_CLEAR,
    CMD_CONFIG_BINARY,
    CMD_UNKNOWN
} bridge_cmd_t;

/* Message queued between command_rx_task and bridge_logic_task */
typedef struct {
    bridge_cmd_t type;
    char device_mac[32];
} bridge_message_t;

/* Init serial mutex (call once before any emit) */
void neiry_protocol_init(void);

/* Core emit functions */
void emit_serial_json(const char *fmt, ...);
void emit_ready_event(void);
void emit_pong_event(void);
void emit_device_connected(const char *mac);
void emit_device_disconnected(const char *mac);
void emit_error(const char *code, const char *message);
void emit_diag_alert(const char *code, const char *message);
void emit_diag_alert_rc(const char *code, int rc, const char *stage);
void emit_diag_recovery(const char *action, const char *reason, uint32_t recoveries_count);
void emit_diag_tick(const char *mac, uint32_t reconnect_attempts, uint32_t alerts_count,
                    uint32_t recoveries_count, uint64_t silence_ms, bool services_ready);
void emit_diag_state(const char *state, const char *reason);
void emit_diag_command(const char *command, const char *device_mac);

/* Stream packet emit (binary or json) */
void emit_stream_packet_binary(const char *mac, uint32_t seq, const int32_t *frames, int frame_count);
void emit_stream_packet_json(const char *mac, uint32_t seq, const int32_t *frames, int frame_count);

/* Scan result emit */
void emit_scan_result_adv(const void *addr, int8_t rssi, const char *name);

/* Counters access */
void neiry_alert_inc(void);
void neiry_recovery_inc(void);
uint32_t neiry_alerts_get(void);
uint32_t neiry_recoveries_get(void);
void neiry_sequence_inc(uint32_t by);
uint32_t neiry_sequence_get(void);

#ifdef __cplusplus
}
#endif

#endif /* NEIRY_PROTOCOL_H */
