#ifndef NEIRY_COMMON_H
#define NEIRY_COMMON_H

#include <stdint.h>
#include <stdbool.h>
#include "host/ble_hs.h"
#include "freertos/queue.h"

#ifdef __cplusplus
extern "C" {
#endif

#define MAX_DEVICES 3

/* --- Protocol types (also in neiry_protocol.h, kept here for session) --- */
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

typedef struct {
    bridge_cmd_t type;
    char device_mac[32];
} bridge_message_t;

/* --- LED types --- */
typedef enum {
    SYS_IDLE = 0,
    SYS_SCANNING,
    SYS_FOUND,
    SYS_CONNECTING,
    SYS_CONNECTED_1,
    SYS_CONNECTED_2,
    SYS_CONNECTED_3,
    SYS_STREAMING_1,
    SYS_STREAMING_2,
    SYS_STREAMING_3,
    SYS_MIXED_SCAN_1,
    SYS_MIXED_SCAN_2,
    SYS_MIXED_CONN_1,
    SYS_ERROR,
    SYS_RECOVERING,
    SYS_STATE_COUNT
} sys_state_t;

typedef enum {
    FLASH_NONE = 0,
    FLASH_FOUND,
    FLASH_CONNECTED,
    FLASH_STREAMING,
    FLASH_DISCONNECTED,
    FLASH_ERROR,
    FLASH_RECOVERY,
    FLASH_EVENT_COUNT
} flash_event_t;

/* --- Startup FSM --- */
typedef enum {
    SETUP_IDLE = 0,
    SETUP_STARTUP_ISSUING_PD,
    SETUP_STARTUP_AWAIT_PD_CB,
    SETUP_STARTUP_DELAY_PD,
    SETUP_STARTUP_ISSUING_IDLE,
    SETUP_STARTUP_AWAIT_IDLE_CB,
    SETUP_STARTUP_DELAY_IDLE,
    SETUP_STARTUP_ISSUING_SETTINGS,
    SETUP_STARTUP_AWAIT_SETTINGS_CB,
    SETUP_STARTUP_DELAY_SETTINGS,
    SETUP_STARTUP_ISSUING_START,
    SETUP_STARTUP_AWAIT_START_CB,
} setup_state_t;

/* --- Session --- */
typedef struct {
    bool in_use;
    char mac[32];
    uint16_t conn_handle;
    bool stream_enabled;
    bool services_ready;
    bool security_initiate_pending;
    bool encrypted;
    uint16_t write_handle;
    uint16_t notify_handle;
    uint16_t notify_cccd_handle;
    uint64_t last_packet_us;
    uint64_t stream_started_us;
    uint32_t reconnect_attempts;
    bool reconnect_pending;
    uint64_t reconnect_due_us;
    uint8_t conn_param_retries;
    setup_state_t setup_state;
    uint64_t setup_due_us;
} device_session_t;

/* --- Global externs (defined in app_main.c for now) --- */
extern device_session_t sessions[MAX_DEVICES];
extern bool scanning;
extern bool ble_ready;
extern uint8_t own_addr_type;
extern ble_addr_t pending_connect_addr;
extern bool connect_inflight;
extern ble_addr_t last_scan_addr;
extern char last_scan_mac[18];
extern bool has_last_scan_addr;
extern char deferred_connect_targets[MAX_DEVICES][32];
extern bool binary_stream_enabled;

#ifdef __cplusplus
}
#endif

#endif /* NEIRY_COMMON_H */
