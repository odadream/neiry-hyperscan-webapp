#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <inttypes.h>
#include <stdarg.h>
#include <unistd.h>

#include "esp_log.h"
#include "esp_timer.h"
#include "led_strip.h"
#include "cJSON.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "nvs_flash.h"

#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "host/ble_gatt.h"
#include "host/util/util.h"
#include "os/os_mbuf.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
#include "store/config/ble_store_config.h"

/* Forward declaration — not in public headers */
extern void ble_store_config_init(void);

static const char *TAG = "neiry_bridge_fw";
static const uint8_t LED_BRIGHTNESS_SCALE_PERCENT = 25;
static const uint8_t CMD_POWER_DOWN = 0x01;
static const uint8_t CMD_GO_IDLE = 0x02;
static const uint8_t CMD_START_SIGNAL = 0x03;
static const uint8_t SETTINGS_PACKET[] = {
    0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01,
    0x03, 0x01, 0x01, 0x01, 0x01, 0x01
};

static const ble_uuid128_t NEIRY_SERVICE_UUID = BLE_UUID128_INIT(0x95, 0xca, 0xdc, 0x24, 0x0e, 0xe5, 0xa9, 0x68, 0x93, 0xf3, 0x34, 0xb5, 0x01, 0x00, 0x40, 0x7e);
static const ble_uuid128_t NEIRY_WRITE_UUID = BLE_UUID128_INIT(0x95, 0xca, 0xdc, 0x24, 0x0e, 0xe5, 0xa9, 0x68, 0x93, 0xf3, 0x34, 0xb5, 0x03, 0x00, 0x40, 0x7e);
static const ble_uuid128_t NEIRY_NOTIFY_UUID = BLE_UUID128_INIT(0x95, 0xca, 0xdc, 0x24, 0x0e, 0xe5, 0xa9, 0x68, 0x93, 0xf3, 0x34, 0xb5, 0x04, 0x00, 0x40, 0x7e);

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

typedef enum {
    LED_WAITING = 0,
    LED_SCANNING = 1,
    LED_FOUND = 2,
    LED_CONNECTED = 3,
    LED_STREAMING = 4,
    LED_ERROR = 5
} led_state_t;

typedef struct {
    bridge_cmd_t type;
    char device_mac[32];
} bridge_message_t;

#define MAX_DEVICES 3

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
} device_session_t;

static QueueHandle_t command_queue = NULL;
static bool ble_ready = false;
static bool scanning = false;
static uint8_t own_addr_type = BLE_OWN_ADDR_PUBLIC;
static ble_addr_t pending_connect_addr = {0};
static ble_addr_t last_scan_addr = {0};
static char last_scan_mac[18] = {0};
static bool has_last_scan_addr = false;
/** Deferred connect targets per MAC waiting for fresh adv random addr. */
static char deferred_connect_targets[MAX_DEVICES][32] = {{0}};
static uint32_t sequence = 0;
static bool binary_stream_enabled = false;
static uint32_t alerts_count = 0;
static uint32_t recoveries_count = 0;
static led_strip_handle_t led_strip = NULL;
static SemaphoreHandle_t serial_log_mutex = NULL;
static led_state_t led_state = LED_WAITING;
static uint64_t led_state_since_us = 0;
static device_session_t sessions[MAX_DEVICES] = {0};

static const char *KNOWN_MACS[] = {
    "c0:33:3e:e4:e5:1c",
    "fc:e3:27:df:34:61",
    "c1:ce:e2:e5:3b:a8",
    "c3:d3:02:0e:6a:a8",
};

static bool is_known_mac(const char *mac) {
    for (size_t i = 0; i < sizeof(KNOWN_MACS) / sizeof(KNOWN_MACS[0]); i++) {
        if (strcmp(KNOWN_MACS[i], mac) == 0) return true;
    }
    return false;
}

static device_session_t *find_session_by_conn(uint16_t conn_handle) {
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (sessions[i].in_use && sessions[i].conn_handle == conn_handle) return &sessions[i];
    }
    return NULL;
}

static device_session_t *find_session_by_mac(const char *mac) {
    if (mac == NULL || mac[0] == '\0') return NULL;
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (sessions[i].in_use && strcmp(sessions[i].mac, mac) == 0) return &sessions[i];
    }
    return NULL;
}

static device_session_t *alloc_session(const char *mac) {
    device_session_t *existing = find_session_by_mac(mac);
    if (existing != NULL) return existing;
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (!sessions[i].in_use) {
            memset(&sessions[i], 0, sizeof(device_session_t));
            sessions[i].in_use = true;
            sessions[i].conn_handle = BLE_HS_CONN_HANDLE_NONE;
            strncpy(sessions[i].mac, mac, sizeof(sessions[i].mac) - 1);
            sessions[i].mac[sizeof(sessions[i].mac) - 1] = '\0';
            return &sessions[i];
        }
    }
    return NULL;
}

static void free_session(device_session_t *session) {
    if (session == NULL) return;
    memset(session, 0, sizeof(device_session_t));
}

static int active_connected_sessions(void) {
    int count = 0;
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (sessions[i].in_use && sessions[i].conn_handle != BLE_HS_CONN_HANDLE_NONE) count++;
    }
    return count;
}

static bool add_deferred_connect_target(const char *mac) {
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (strcmp(deferred_connect_targets[i], mac) == 0) return true;
    }
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (deferred_connect_targets[i][0] == '\0') {
            strncpy(deferred_connect_targets[i], mac, sizeof(deferred_connect_targets[i]) - 1);
            deferred_connect_targets[i][sizeof(deferred_connect_targets[i]) - 1] = '\0';
            return true;
        }
    }
    return false;
}

static void remove_deferred_connect_target(const char *mac) {
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (strcmp(deferred_connect_targets[i], mac) == 0) {
            deferred_connect_targets[i][0] = '\0';
        }
    }
}

static void emit_serial_json(const char *fmt, ...) {
    if (serial_log_mutex != NULL) {
        (void)xSemaphoreTake(serial_log_mutex, portMAX_DELAY);
    }
    va_list args;
    va_start(args, fmt);
    (void)vprintf(fmt, args);
    va_end(args);
    if (serial_log_mutex != NULL) {
        (void)xSemaphoreGive(serial_log_mutex);
    }
}

static void emit_ready_event(void) { emit_serial_json("{\"type\":\"bridge.ready\",\"ts\":\"%" PRIu64 "\"}\n", esp_timer_get_time()); }
static void emit_pong_event(void) { emit_serial_json("{\"type\":\"pong\",\"ts\":\"%" PRIu64 "\"}\n", esp_timer_get_time()); }
static void emit_device_connected(const char *mac) { emit_serial_json("{\"type\":\"device.connected\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\"}\n", esp_timer_get_time(), mac); }
static void emit_device_disconnected(const char *mac) { emit_serial_json("{\"type\":\"device.disconnected\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\"}\n", esp_timer_get_time(), mac); }

static void emit_error(const char *code, const char *message) {
    emit_serial_json("{\"type\":\"error\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"code\":\"%s\",\"message\":\"%s\",\"retryable\":true}}\n", esp_timer_get_time(), code, message);
}

static void emit_diag_alert(const char *code, const char *message) {
    alerts_count++;
    emit_serial_json("{\"type\":\"diag.alert\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"code\":\"%s\",\"message\":\"%s\"}}\n", esp_timer_get_time(), code, message);
}

static void emit_diag_alert_rc(const char *code, int rc, const char *stage) {
    char msg[96];
    (void)snprintf(msg, sizeof(msg), "%s rc=%d", stage, rc);
    emit_diag_alert(code, msg);
}

static void emit_diag_recovery(const char *action, const char *reason) {
    recoveries_count++;
    emit_serial_json("{\"type\":\"diag.recovery\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"action\":\"%s\",\"reason\":\"%s\",\"count\":%" PRIu32 "}}\n", esp_timer_get_time(), action, reason, recoveries_count);
}

static void emit_diag_tick(void) {
    uint64_t now = esp_timer_get_time();
    for (int i = 0; i < MAX_DEVICES; i++) {
        if (!sessions[i].in_use) continue;
        uint64_t silence_ms = sessions[i].last_packet_us == 0 ? 0 : (now - sessions[i].last_packet_us) / 1000;
        emit_serial_json("{\"type\":\"diag.tick\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\",\"payload\":{\"reconnectAttempts\":%" PRIu32 ",\"alerts\":%" PRIu32 ",\"recoveries\":%" PRIu32 ",\"silenceMs\":%" PRIu64 ",\"servicesReady\":%s}}\n",
                         now,
                         sessions[i].mac,
                         sessions[i].reconnect_attempts,
                         alerts_count,
                         recoveries_count,
                         silence_ms,
                         sessions[i].services_ready ? "true" : "false");
    }
}

static void emit_diag_state(const char *state, const char *reason) {
    emit_serial_json("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"%s\",\"reason\":\"%s\"}}\n", esp_timer_get_time(), state, reason);
}

static void emit_diag_command(const char *command, const char *device_mac) {
    emit_serial_json("{\"type\":\"diag.command\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"command\":\"%s\",\"deviceMac\":\"%s\"}}\n", esp_timer_get_time(), command, device_mac == NULL ? "" : device_mac);
}

static void led_apply_rgb(uint8_t r, uint8_t g, uint8_t b) {
    if (led_strip == NULL) return;
    uint8_t rs = (uint8_t)((r * LED_BRIGHTNESS_SCALE_PERCENT) / 100);
    uint8_t gs = (uint8_t)((g * LED_BRIGHTNESS_SCALE_PERCENT) / 100);
    uint8_t bs = (uint8_t)((b * LED_BRIGHTNESS_SCALE_PERCENT) / 100);
    (void)led_strip_set_pixel(led_strip, 0, rs, gs, bs);
    (void)led_strip_refresh(led_strip);
}

static void set_led_state(led_state_t state, const char *reason) {
    led_state = state;
    led_state_since_us = esp_timer_get_time();
    switch (state) {
        case LED_WAITING: emit_diag_state("waiting", reason); break;
        case LED_SCANNING: emit_diag_state("scanning", reason); break;
        case LED_FOUND: emit_diag_state("found", reason); break;
        case LED_CONNECTED: emit_diag_state("connected", reason); break;
        case LED_STREAMING: emit_diag_state("streaming", reason); break;
        case LED_ERROR: emit_diag_state("error", reason); break;
        default: break;
    }
}

static void update_led_pattern(void) {
    uint64_t now = esp_timer_get_time();
    uint64_t elapsed_ms = (now - led_state_since_us) / 1000;
    switch (led_state) {
        case LED_WAITING:
            led_apply_rgb(0, 0, 16);
            break;
        case LED_SCANNING:
            if ((elapsed_ms / 250) % 2 == 0) led_apply_rgb(24, 12, 0);
            else led_apply_rgb(0, 0, 0);
            break;
        case LED_FOUND:
            if (elapsed_ms < 900) {
                if ((elapsed_ms / 120) % 2 == 0) led_apply_rgb(0, 20, 20);
                else led_apply_rgb(0, 0, 0);
            } else {
                set_led_state(LED_SCANNING, "resume-scan");
            }
            break;
        case LED_CONNECTED:
            led_apply_rgb(0, 24, 0);
            break;
        case LED_STREAMING:
            if ((elapsed_ms / 120) % 2 == 0) led_apply_rgb(0, 40, 0);
            else led_apply_rgb(0, 8, 0);
            break;
        case LED_ERROR:
            if ((elapsed_ms / 150) % 2 == 0) led_apply_rgb(40, 0, 0);
            else led_apply_rgb(0, 0, 0);
            break;
        default:
            led_apply_rgb(0, 0, 0);
            break;
    }
}

static int32_t parse_int24_le(const uint8_t *p) {
    uint32_t val = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16);
    if (val & 0x800000) val |= 0xFF000000;
    return (int32_t)val;
}

static void emit_stream_packet_json(const char *mac, uint32_t seq, const int32_t *frames, int frame_count) {
    char buf[768];
    char *p = buf;
    int remaining = sizeof(buf);
    int n = snprintf(p, remaining, "{\"type\":\"stream.packet\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\",\"payload\":{\"sequence\":%" PRIu32 ",\"sampleRate\":250,\"frames\":[", esp_timer_get_time(), mac, seq);
    p += n; remaining -= n;
    for (int i = 0; i < frame_count; i++) {
        n = snprintf(p, remaining, "%s[%" PRId32 ",%" PRId32 ",%" PRId32 ",%" PRId32 "]",
            i > 0 ? "," : "",
            frames[i * 4 + 0], frames[i * 4 + 1], frames[i * 4 + 2], frames[i * 4 + 3]);
        p += n; remaining -= n;
    }
    n = snprintf(p, remaining, "]}}\n");
    p += n; remaining -= n;
    (void)remaining;
    emit_serial_json("%s", buf);
}

static bool mac_str_to_bytes(const char *mac, uint8_t out[6]) {
    unsigned int b[6];
    if (sscanf(mac, "%x:%x:%x:%x:%x:%x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) return false;
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)b[i];
    return true;
}

#define BINARY_PACKET_SIZE 112

static void emit_stream_packet_binary(const char *mac, uint32_t seq, const int32_t *frames, int frame_count) {
    if (serial_log_mutex != NULL) {
        (void)xSemaphoreTake(serial_log_mutex, portMAX_DELAY);
    }
    uint8_t pkt[BINARY_PACKET_SIZE];
    pkt[0] = 0xAA;
    uint8_t mac_bytes[6];
    if (!mac_str_to_bytes(mac, mac_bytes)) {
        memset(mac_bytes, 0, 6);
    }
    for (int i = 0; i < 6; i++) pkt[1 + i] = mac_bytes[i];
    pkt[7] = (uint8_t)(seq & 0xFF);
    pkt[8] = (uint8_t)((seq >> 8) & 0xFF);
    pkt[9] = (uint8_t)((seq >> 16) & 0xFF);
    pkt[10] = (uint8_t)((seq >> 24) & 0xFF);
    uint32_t ts = (uint32_t)(esp_timer_get_time() / 1000);
    pkt[11] = (uint8_t)(ts & 0xFF);
    pkt[12] = (uint8_t)((ts >> 8) & 0xFF);
    pkt[13] = (uint8_t)((ts >> 16) & 0xFF);
    pkt[14] = (uint8_t)((ts >> 24) & 0xFF);
    int fcount = frame_count > 8 ? 8 : frame_count;
    for (int i = 0; i < fcount; i++) {
        for (int ch = 0; ch < 4; ch++) {
            int32_t val = frames[i * 4 + ch];
            int offset = 15 + i * 12 + ch * 3;
            pkt[offset] = (uint8_t)(val & 0xFF);
            pkt[offset + 1] = (uint8_t)((val >> 8) & 0xFF);
            pkt[offset + 2] = (uint8_t)((val >> 16) & 0xFF);
        }
    }
    for (int i = fcount; i < 8; i++) {
        for (int ch = 0; ch < 4; ch++) {
            int offset = 15 + i * 12 + ch * 3;
            pkt[offset] = 0;
            pkt[offset + 1] = 0;
            pkt[offset + 2] = 0;
        }
    }
    uint8_t checksum = 0;
    for (int i = 0; i < BINARY_PACKET_SIZE - 1; i++) {
        checksum ^= pkt[i];
    }
    pkt[BINARY_PACKET_SIZE - 1] = checksum;
    (void)write(STDOUT_FILENO, pkt, sizeof(pkt));
    if (serial_log_mutex != NULL) {
        (void)xSemaphoreGive(serial_log_mutex);
    }
}

static void emit_scan_result_adv(const ble_addr_t *addr, int rssi, const char *name) {
    char mac[18] = {0};
    snprintf(mac, sizeof(mac), "%02x:%02x:%02x:%02x:%02x:%02x", addr->val[5], addr->val[4], addr->val[3], addr->val[2], addr->val[1], addr->val[0]);
    if (name == NULL || name[0] == '\0') name = "Unknown";
    emit_serial_json("{\"type\":\"scan.result\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"mac\":\"%s\",\"name\":\"%s\",\"rssi\":%d,\"addrType\":%u}}\n", esp_timer_get_time(), mac, name, rssi, (unsigned)addr->type);
}

static void format_mac_from_ble_addr(const ble_addr_t *addr, char *out, size_t out_len) {
    snprintf(out, out_len, "%02x:%02x:%02x:%02x:%02x:%02x", addr->val[5], addr->val[4], addr->val[3], addr->val[2], addr->val[1], addr->val[0]);
}

static bool enqueue_device_connect(const char *mac) {
    bridge_message_t m = {.type = CMD_DEVICE_CONNECT};
    strncpy(m.device_mac, mac, sizeof(m.device_mac) - 1);
    m.device_mac[sizeof(m.device_mac) - 1] = '\0';
    return xQueueSend(command_queue, &m, pdMS_TO_TICKS(20)) == pdTRUE;
}

static void invalidate_scan_addr_cache(void) {
    has_last_scan_addr = false;
    last_scan_mac[0] = '\0';
    memset(&last_scan_addr, 0, sizeof(last_scan_addr));
}

static int gatt_write_done(uint16_t conn_handle, const struct ble_gatt_error *error, struct ble_gatt_attr *attr, void *arg) {
    (void)conn_handle; (void)attr; (void)arg;
    if (error->status != 0) emit_diag_alert("GATT_WRITE_FAILED", "write callback non-zero");
    return 0;
}

static int mtu_exchange_cb(uint16_t conn_handle, const struct ble_gatt_error *error, uint16_t mtu, void *arg) {
    (void)conn_handle; (void)mtu; (void)arg;
    if (error->status == 0) {
        emit_diag_state("mtu-exchanged", "gatt-mtu-ready");
    } else {
        emit_diag_alert_rc("MTU_EXCHANGE_FAILED", error->status, "mtu exchange");
    }
    return 0;
}

static void update_connection_params(uint16_t conn_handle) {
    struct ble_gap_upd_params params = {
        .itvl_min = 6,
        .itvl_max = 12,
        .latency = 0,
        .supervision_timeout = 100,
        .min_ce_len = 0,
        .max_ce_len = 0
    };
    int rc = ble_gap_update_params(conn_handle, &params);
    if (rc != 0) emit_diag_alert_rc("CONN_PARAMS_UPDATE_FAILED", rc, "ble_gap_update_params");
}

static int run_startup_sequence(device_session_t *session) {
    if (session == NULL || !session->services_ready || session->write_handle == 0) return -1;
    emit_diag_command("startup-seq","power-down-pre");
    int rc = ble_gattc_write_flat(session->conn_handle, session->write_handle, &CMD_POWER_DOWN, 1, gatt_write_done, NULL);
    if (rc != 0) {
        emit_diag_alert_rc("STARTUP_WRITE_POWER_DOWN_RC", rc, "ble_gattc_write_flat");
        return rc;
    }
    vTaskDelay(pdMS_TO_TICKS(1200));
    emit_diag_command("startup-seq","go-idle-pre");
    rc = ble_gattc_write_flat(session->conn_handle, session->write_handle, &CMD_GO_IDLE, 1, gatt_write_done, NULL);
    if (rc != 0) {
        emit_diag_alert_rc("STARTUP_WRITE_GO_IDLE_RC", rc, "ble_gattc_write_flat");
        return rc;
    }
    vTaskDelay(pdMS_TO_TICKS(50));
    emit_diag_command("startup-seq","settings-pre");
    rc = ble_gattc_write_flat(session->conn_handle, session->write_handle, SETTINGS_PACKET, sizeof(SETTINGS_PACKET), gatt_write_done, NULL);
    if (rc != 0) {
        emit_diag_alert_rc("STARTUP_WRITE_SETTINGS_RC", rc, "ble_gattc_write_flat");
        return rc;
    }
    vTaskDelay(pdMS_TO_TICKS(50));
    emit_diag_command("startup-seq","start-signal-pre");
    return ble_gattc_write_flat(session->conn_handle, session->write_handle, &CMD_START_SIGNAL, 1, gatt_write_done, NULL);
}

static int dsc_discovery_cb(uint16_t conn_handle, const struct ble_gatt_error *error, uint16_t chr_val_handle, const struct ble_gatt_dsc *dsc, void *arg) {
    (void)conn_handle; (void)chr_val_handle; (void)arg;
    device_session_t *session = find_session_by_conn(conn_handle);
    if (session == NULL) return 0;
    if (error->status == 0 && dsc != NULL) {
        if (dsc->uuid.u.type == BLE_UUID_TYPE_16) {
            const ble_uuid16_t *u = (const ble_uuid16_t *)&dsc->uuid;
            if (u->value == 0x2902 && session->notify_cccd_handle == 0) session->notify_cccd_handle = dsc->handle;
        }
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        session->services_ready = (session->write_handle != 0 && session->notify_handle != 0 && session->notify_cccd_handle != 0);
        if (!session->services_ready) return 0;
        emit_diag_state("services-ready", "gatt-ready");
        int rc_mtu = ble_gattc_exchange_mtu(session->conn_handle, mtu_exchange_cb, NULL);
        if (rc_mtu != 0 && rc_mtu != BLE_HS_EALREADY) emit_diag_alert_rc("MTU_EXCHANGE_START_FAILED", rc_mtu, "ble_gattc_exchange_mtu");
        session->security_initiate_pending = true;
        uint8_t cccd[2] = {0x01, 0x00};
        int rc = ble_gattc_write_flat(session->conn_handle, session->notify_cccd_handle, cccd, sizeof(cccd), gatt_write_done, NULL);
        if (rc != 0) emit_diag_alert("CCCD_WRITE_FAILED", "failed to enable notify");
        return 0;
    }
    emit_diag_alert("DSC_DISCOVERY_FAILED", "descriptor discovery failed");
    return 0;
}

static int chr_discovery_cb(uint16_t conn_handle, const struct ble_gatt_error *error, const struct ble_gatt_chr *chr, void *arg) {
    (void)conn_handle; (void)arg;
    device_session_t *session = find_session_by_conn(conn_handle);
    if (session == NULL) return 0;
    if (error->status == 0 && chr != NULL) {
        if (ble_uuid_cmp(&chr->uuid.u, &NEIRY_WRITE_UUID.u) == 0) session->write_handle = chr->val_handle;
        if (ble_uuid_cmp(&chr->uuid.u, &NEIRY_NOTIFY_UUID.u) == 0) session->notify_handle = chr->val_handle;
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        if (session->notify_handle != 0) {
            int rc = ble_gattc_disc_all_dscs(session->conn_handle, session->notify_handle, session->notify_handle + 20, dsc_discovery_cb, NULL);
            if (rc != 0) emit_diag_alert("DSC_DISCOVERY_START_FAILED", "cannot start dsc discovery");
        }
        return 0;
    }
    emit_diag_alert("CHR_DISCOVERY_FAILED", "characteristic discovery failed");
    return 0;
}

static int svc_discovery_cb(uint16_t conn_handle, const struct ble_gatt_error *error, const struct ble_gatt_svc *service, void *arg) {
    (void)arg;
    if (error->status == 0 && service != NULL) {
        int rc = ble_gattc_disc_all_chrs(conn_handle, service->start_handle, service->end_handle, chr_discovery_cb, NULL);
        if (rc != 0) emit_diag_alert("CHR_DISCOVERY_START_FAILED", "cannot start chr discovery");
        return 0;
    }
    if (error->status != BLE_HS_EDONE) emit_diag_alert("SVC_DISCOVERY_FAILED", "service discovery failed");
    return 0;
}

static bridge_cmd_t parse_command_type_text(const char *type) {
    if (strcmp(type, "scan.start") == 0) return CMD_SCAN_START;
    if (strcmp(type, "scan.stop") == 0) return CMD_SCAN_STOP;
    if (strcmp(type, "device.connect") == 0) return CMD_DEVICE_CONNECT;
    if (strcmp(type, "device.disconnect") == 0) return CMD_DEVICE_DISCONNECT;
    if (strcmp(type, "stream.start") == 0) return CMD_STREAM_START;
    if (strcmp(type, "stream.stop") == 0) return CMD_STREAM_STOP;
    if (strcmp(type, "ping") == 0) return CMD_PING;
    if (strcmp(type, "diag.snapshot") == 0) return CMD_DIAG_SNAPSHOT;
    if (strcmp(type, "bond.clear") == 0) return CMD_BOND_CLEAR;
    if (strcmp(type, "config.binary") == 0) return CMD_CONFIG_BINARY;
    return CMD_UNKNOWN;
}

static bridge_cmd_t parse_command_type_fallback(const char *line) {
    if (strstr(line, "\"type\":\"scan.start\"") != NULL) return CMD_SCAN_START;
    if (strstr(line, "\"type\":\"scan.stop\"") != NULL) return CMD_SCAN_STOP;
    if (strstr(line, "\"type\":\"device.connect\"") != NULL) return CMD_DEVICE_CONNECT;
    if (strstr(line, "\"type\":\"device.disconnect\"") != NULL) return CMD_DEVICE_DISCONNECT;
    if (strstr(line, "\"type\":\"stream.start\"") != NULL) return CMD_STREAM_START;
    if (strstr(line, "\"type\":\"stream.stop\"") != NULL) return CMD_STREAM_STOP;
    if (strstr(line, "\"type\":\"ping\"") != NULL) return CMD_PING;
    if (strstr(line, "\"type\":\"diag.snapshot\"") != NULL) return CMD_DIAG_SNAPSHOT;
    if (strstr(line, "\"type\":\"bond.clear\"") != NULL) return CMD_BOND_CLEAR;
    if (strstr(line, "\"type\":\"config.binary\"") != NULL) return CMD_CONFIG_BINARY;
    return CMD_UNKNOWN;
}

static void extract_device_mac_fallback(const char *line, char *output, size_t output_size) {
    const char *key = strstr(line, "\"deviceMac\"");
    if (key == NULL) { output[0] = '\0'; return; }
    const char *colon = strchr(key, ':');
    if (colon == NULL) { output[0] = '\0'; return; }
    const char *start = strchr(colon, '"');
    if (start == NULL) { output[0] = '\0'; return; }
    start += 1;
    const char *end = strchr(start, '"');
    if (end == NULL || end <= start) { output[0] = '\0'; return; }
    size_t len = (size_t)(end - start);
    if (len >= output_size) len = output_size - 1;
    memcpy(output, start, len);
    output[len] = '\0';
}

static bool extract_any_mac_pattern(const char *line, char *output, size_t output_size) {
    if (output_size < 18) return false;
    unsigned int b0, b1, b2, b3, b4, b5;
    int matched = sscanf(
        line,
        "%*[^0-9A-Fa-f]%2x:%2x:%2x:%2x:%2x:%2x",
        &b0,
        &b1,
        &b2,
        &b3,
        &b4,
        &b5
    );
    if (matched != 6) return false;
    snprintf(output, output_size, "%02x:%02x:%02x:%02x:%02x:%02x", b0, b1, b2, b3, b4, b5);
    return true;
}

static void parse_json_command(const char *line, bridge_message_t *msg) {
    cJSON *root = cJSON_Parse(line);
    if (root == NULL) {
        msg->type = parse_command_type_fallback(line);
        extract_device_mac_fallback(line, msg->device_mac, sizeof(msg->device_mac));
        return;
    }

    const cJSON *type_item = cJSON_GetObjectItemCaseSensitive(root, "type");
    if (cJSON_IsString(type_item) && type_item->valuestring != NULL) {
        msg->type = parse_command_type_text(type_item->valuestring);
    } else {
        msg->type = parse_command_type_fallback(line);
    }

    msg->device_mac[0] = '\0';
    const cJSON *mac_item = cJSON_GetObjectItemCaseSensitive(root, "deviceMac");
    if (cJSON_IsString(mac_item) && mac_item->valuestring != NULL) {
        strncpy(msg->device_mac, mac_item->valuestring, sizeof(msg->device_mac) - 1);
        msg->device_mac[sizeof(msg->device_mac) - 1] = '\0';
    } else if (msg->type == CMD_DEVICE_CONNECT || msg->type == CMD_DEVICE_DISCONNECT ||
               msg->type == CMD_STREAM_START || msg->type == CMD_STREAM_STOP) {
        extract_device_mac_fallback(line, msg->device_mac, sizeof(msg->device_mac));
        if (msg->device_mac[0] == '\0') {
            (void)extract_any_mac_pattern(line, msg->device_mac, sizeof(msg->device_mac));
        }
    }

    cJSON_Delete(root);
}

static void stop_scan(void) {
    if (!scanning) return;
    int rc = ble_gap_disc_cancel();
    if (rc != 0 && rc != BLE_HS_EALREADY) ESP_LOGW(TAG, "ble_gap_disc_cancel rc=%d", rc);
    scanning = false;
}

static void start_connect(const char *mac);

static int gap_event_handler(struct ble_gap_event *event, void *arg) {
    (void)arg;
    device_session_t *session = NULL;
    switch (event->type) {
        case BLE_GAP_EVENT_DISC: {
            struct ble_hs_adv_fields fields;
            memset(&fields, 0, sizeof(fields));
            (void)ble_hs_adv_parse_fields(&fields, event->disc.data, event->disc.length_data);
            char name[32] = {0};
            if (fields.name != NULL && fields.name_len > 0) {
                size_t len = fields.name_len < sizeof(name) - 1 ? fields.name_len : sizeof(name) - 1;
                memcpy(name, fields.name, len);
                name[len] = '\0';
            }
            if (name[0] != '\0' && strstr(name, "Headband") != NULL) {
                emit_scan_result_adv(&event->disc.addr, event->disc.rssi, name);
                format_mac_from_ble_addr(&event->disc.addr, last_scan_mac, sizeof(last_scan_mac));
                last_scan_addr = event->disc.addr;
                has_last_scan_addr = true;
                set_led_state(LED_FOUND, "scan-result");
                for (int i = 0; i < MAX_DEVICES; i++) {
                    if (deferred_connect_targets[i][0] != '\0' && strcmp(last_scan_mac, deferred_connect_targets[i]) == 0) {
                        char mac_copy[32];
                        strncpy(mac_copy, deferred_connect_targets[i], sizeof(mac_copy) - 1);
                        mac_copy[sizeof(mac_copy) - 1] = '\0';
                        deferred_connect_targets[i][0] = '\0';
                        if (!enqueue_device_connect(mac_copy)) {
                            strncpy(deferred_connect_targets[i], mac_copy, sizeof(deferred_connect_targets[i]) - 1);
                            deferred_connect_targets[i][sizeof(deferred_connect_targets[i]) - 1] = '\0';
                            emit_diag_alert("QUEUE_FULL", "defer connect after scan");
                        } else {
                            emit_diag_recovery("scan-hit-connect", "fresh-ble-addr");
                        }
                    }
                }
            }
            return 0;
        }
        case BLE_GAP_EVENT_DISC_COMPLETE:
            scanning = false;
            return 0;
        case BLE_GAP_EVENT_CONNECT:
            if (event->connect.status == 0) {
                struct ble_gap_conn_desc desc;
                char mac[32] = {0};
                if (ble_gap_conn_find(event->connect.conn_handle, &desc) == 0) {
                    format_mac_from_ble_addr(&desc.peer_id_addr, mac, sizeof(mac));
                }
                session = alloc_session(mac[0] != '\0' ? mac : last_scan_mac);
                if (session == NULL) {
                    ble_gap_terminate(event->connect.conn_handle, BLE_ERR_REM_USER_CONN_TERM);
                    emit_diag_alert("SESSION_LIMIT", "no free session slots");
                    return 0;
                }
                session->conn_handle = event->connect.conn_handle;
                session->reconnect_attempts = 0;
                session->reconnect_pending = false;
                session->write_handle = 0;
                session->notify_handle = 0;
                session->notify_cccd_handle = 0;
                session->services_ready = false;
                session->encrypted = false;
                remove_deferred_connect_target(session->mac);
                emit_device_connected(session->mac);
                set_led_state(LED_CONNECTED, "ble-connected");
                emit_serial_json("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"connect-params\",\"reason\":\"initial\",\"itvl\":%u,\"latency\":%u,\"timeout\":%u}}\n",
                                 esp_timer_get_time(),
                                 (unsigned)desc.conn_itvl,
                                 (unsigned)desc.conn_latency,
                                 (unsigned)desc.supervision_timeout);
                update_connection_params(session->conn_handle);
                /* Request 2M PHY for this connection (fallback to 1M if peripheral rejects) */
                int rc_phy_conn = ble_gap_set_prefered_le_phy(session->conn_handle, BLE_GAP_LE_PHY_2M_MASK, BLE_GAP_LE_PHY_2M_MASK, 0);
                if (rc_phy_conn != 0) emit_diag_alert_rc("PHY_CONN_FAILED", rc_phy_conn, "ble_gap_set_preferred_le_phy");
                int rc = ble_gattc_disc_svc_by_uuid(session->conn_handle, &NEIRY_SERVICE_UUID.u, svc_discovery_cb, NULL);
                if (rc != 0) emit_diag_alert("SVC_DISCOVERY_START_FAILED", "cannot start service discovery");
            } else {
                invalidate_scan_addr_cache();
                emit_diag_alert_rc("CONNECT_FAILED", event->connect.status, "gap connect");
                emit_error("CONNECT_FAILED", "BLE connect failed");
                set_led_state(LED_ERROR, "connect-failed");
            }
            return 0;
        case BLE_GAP_EVENT_DISCONNECT:
            emit_diag_alert_rc("DISCONNECT_REASON", (int)event->disconnect.reason, "gap disconnect");
            session = find_session_by_conn(event->disconnect.conn.conn_handle);
            if (session != NULL) {
                session->conn_handle = BLE_HS_CONN_HANDLE_NONE;
                session->stream_enabled = false;
                session->stream_started_us = 0;
                session->services_ready = false;
                session->encrypted = false;
                session->security_initiate_pending = false;
                session->reconnect_pending = true;
                session->reconnect_due_us = esp_timer_get_time() + 800000ULL;
                session->reconnect_attempts++;
                emit_device_disconnected(session->mac);
            }
            invalidate_scan_addr_cache();
            emit_diag_recovery("auto-reconnect", "disconnect");
            set_led_state(LED_WAITING, "disconnected");
            return 0;
        case BLE_GAP_EVENT_CONN_UPDATE:
            if (event->conn_update.status == 0) {
                struct ble_gap_conn_desc desc_upd;
                unsigned itvl = 0, lat = 0, tmo = 0;
                if (ble_gap_conn_find(event->conn_update.conn_handle, &desc_upd) == 0) {
                    itvl = desc_upd.conn_itvl;
                    lat = desc_upd.conn_latency;
                    tmo = desc_upd.supervision_timeout;
                }
                emit_serial_json("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"conn-updated\",\"reason\":\"connection-params-updated\",\"itvl\":%u,\"latency\":%u,\"timeout\":%u}}\n",
                                 esp_timer_get_time(), itvl, lat, tmo);
                session = find_session_by_conn(event->conn_update.conn_handle);
                if (session != NULL && itvl > 12 && session->conn_param_retries < 3) {
                    session->conn_param_retries++;
                    emit_diag_recovery("conn-params-retry", "peripheral-overrode-interval");
                    update_connection_params(event->conn_update.conn_handle);
                }
            } else {
                emit_diag_alert_rc("CONN_UPDATE_FAILED", event->conn_update.status, "gap conn update");
            }
            return 0;
        case BLE_GAP_EVENT_REPEAT_PAIRING: {
            struct ble_gap_conn_desc desc;
            int rc_rp = ble_gap_conn_find(event->repeat_pairing.conn_handle, &desc);
            if (rc_rp == 0) {
                ble_store_util_delete_peer(&desc.peer_id_addr);
            }
            emit_diag_recovery("repeat-pairing", "old bond deleted, retrying");
            return BLE_GAP_REPEAT_PAIRING_RETRY;
        }
        case BLE_GAP_EVENT_PHY_UPDATE_COMPLETE:
            if (event->phy_updated.status == 0) {
                emit_serial_json("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"phy-updated\",\"tx_phy\":%u,\"rx_phy\":%u}}\n",
                                 esp_timer_get_time(),
                                 (unsigned)event->phy_updated.tx_phy,
                                 (unsigned)event->phy_updated.rx_phy);
            } else {
                emit_diag_alert_rc("PHY_UPDATE_FAILED", event->phy_updated.status, "gap phy update");
            }
            return 0;
        case BLE_GAP_EVENT_DATA_LEN_CHG:
            emit_serial_json("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"data-len-changed\",\"max_tx_octets\":%u,\"max_tx_time\":%u}}\n",
                             esp_timer_get_time(),
                             (unsigned)event->data_len_chg.max_tx_octets,
                             (unsigned)event->data_len_chg.max_tx_time);
            return 0;
        case BLE_GAP_EVENT_ENC_CHANGE:
            session = find_session_by_conn(event->enc_change.conn_handle);
            if (session == NULL) return 0;
            if (event->enc_change.status == 0) {
                session->encrypted = true;
                emit_diag_state("encrypted", "security-established");
            } else {
                emit_diag_alert_rc("ENCRYPTION_FAILED", event->enc_change.status, "gap enc change");
            }
            return 0;
        case BLE_GAP_EVENT_NOTIFY_RX: {
            session = find_session_by_conn(event->notify_rx.conn_handle);
            if (session == NULL) return 0;
            if (event->notify_rx.attr_handle != session->notify_handle) return 0;
            if (!session->stream_enabled) return 0;
            if (event->notify_rx.om == NULL) return 0;
            uint16_t bytes = OS_MBUF_PKTLEN(event->notify_rx.om);
            if (bytes < 17) return 0;
            uint8_t pkt[128];
            uint16_t len = bytes < sizeof(pkt) ? bytes : sizeof(pkt);
            if (os_mbuf_copydata(event->notify_rx.om, 0, len, pkt) != 0) return 0;
            uint32_t counter = pkt[0] | ((uint32_t)pkt[1] << 8) | ((uint32_t)pkt[2] << 16) | ((uint32_t)pkt[3] << 24);
            counter >>= 3;
            int frame_count = (int)(len - 4) / 13;
            if (frame_count > 8) frame_count = 8;
            if (frame_count < 1) return 0;
            int32_t frames[32];
            for (int i = 0; i < frame_count; i++) {
                int base = 4 + i * 13 + 1;
                frames[i * 4 + 0] = parse_int24_le(&pkt[base]);
                frames[i * 4 + 1] = parse_int24_le(&pkt[base + 3]);
                frames[i * 4 + 2] = parse_int24_le(&pkt[base + 6]);
                frames[i * 4 + 3] = parse_int24_le(&pkt[base + 9]);
            }
            session->last_packet_us = esp_timer_get_time();
            if (binary_stream_enabled) {
                emit_stream_packet_binary(session->mac, counter, frames, frame_count);
            } else {
                emit_stream_packet_json(session->mac, counter, frames, frame_count);
            }
            sequence += frame_count;
            return 0;
        }
        default:
            return 0;
    }
}

static void start_scan(void) {
    if (!ble_ready) { emit_error("BLE_NOT_READY", "nimble host is not synced"); return; }
    int cancel_rc = ble_gap_conn_cancel();
    if (cancel_rc != 0 && cancel_rc != BLE_HS_EALREADY) {
        emit_diag_alert_rc("CONNECT_CANCEL_FAILED", cancel_rc, "ble_gap_conn_cancel");
    }
    if (scanning) (void)ble_gap_disc_cancel();
    struct ble_gap_disc_params params = {0};
    params.passive = 0;
    params.itvl = 0x30;
    params.window = 0x30;
    params.filter_duplicates = 1;
    int rc = ble_gap_disc(own_addr_type, BLE_HS_FOREVER, &params, gap_event_handler, NULL);
    if (rc != 0) { emit_error("SCAN_START_FAILED", "ble_gap_disc failed"); return; }
    scanning = true;
    set_led_state(LED_SCANNING, "scan-start");
}

static void start_connect(const char *mac) {
    if (!ble_ready) { emit_error("BLE_NOT_READY", "nimble host is not synced"); return; }
    if (find_session_by_mac(mac) == NULL && alloc_session(mac) == NULL) {
        emit_error("SESSION_LIMIT", "no free session slots");
        return;
    }
    if (active_connected_sessions() >= MAX_DEVICES) {
        emit_error("BUSY", "session slots exhausted");
        return;
    }
    stop_scan();
    device_session_t *session = find_session_by_mac(mac);
    if (session != NULL) session->reconnect_pending = false;
    if (has_last_scan_addr && strcmp(last_scan_mac, mac) == 0) {
        remove_deferred_connect_target(mac);
        pending_connect_addr = last_scan_addr;
        emit_diag_alert_rc("CONNECT_ATTEMPT_ADDR_TYPE", pending_connect_addr.type, "connect addrType");
        int rc = ble_gap_connect(own_addr_type, &pending_connect_addr, 15000, NULL, gap_event_handler, NULL);
        if (rc != 0) {
            if (rc == BLE_HS_EBUSY || rc == BLE_HS_EALREADY) {
                (void)add_deferred_connect_target(mac);
                emit_diag_recovery("connect-deferred-retry", "gap busy");
                emit_diag_state("scanning", "retry-connect-after-busy");
                start_scan();
                return;
            }
            emit_diag_alert_rc("CONNECT_START_FAILED_RC", rc, "ble_gap_connect");
            emit_error("CONNECT_START_FAILED", "ble_gap_connect failed");
            set_led_state(LED_ERROR, "connect-start-failed");
        }
        return;
    }
    if (!add_deferred_connect_target(mac)) {
        emit_error("SESSION_LIMIT", "deferred connect queue full");
        return;
    }
    {
        char msg[96];
        snprintf(msg, sizeof(msg), "target=%s", mac);
        emit_diag_alert("CONNECT_DEFERRED", msg);
    }
    emit_diag_state("scanning", "await-adv-for-connect");
    start_scan();
}

static void disconnect_current(device_session_t *session) {
    if (session == NULL || session->conn_handle == BLE_HS_CONN_HANDLE_NONE) return;
    int rc = ble_gap_terminate(session->conn_handle, BLE_ERR_REM_USER_CONN_TERM);
    if (rc != 0) ESP_LOGW(TAG, "ble_gap_terminate rc=%d", rc);
}

static void command_rx_task(void *arg) {
    (void)arg;
    char line[512];
    size_t line_len = 0;
    while (true) {
        int ch = fgetc(stdin);
        if (ch == EOF) {
            vTaskDelay(pdMS_TO_TICKS(20));
            continue;
        }
        if (ch == '\r') continue;
        if (ch != '\n') {
            if (line_len < sizeof(line) - 1) {
                line[line_len++] = (char)ch;
            } else {
                // Drop oversized partial line and wait for next full command.
                line_len = 0;
            }
            continue;
        }
        line[line_len] = '\0';
        line_len = 0;
        // Ignore firmware-emitted events looped back over serial.
        if (strstr(line, "\"id\"") == NULL) continue;
        bridge_message_t msg = {0};
        parse_json_command(line, &msg);
        if (msg.type == CMD_UNKNOWN) continue;
        if (msg.type == CMD_CONFIG_BINARY) {
            cJSON *root = cJSON_Parse(line);
            if (root != NULL) {
                const cJSON *payload = cJSON_GetObjectItemCaseSensitive(root, "payload");
                const cJSON *enabled = NULL;
                if (cJSON_IsObject(payload)) {
                    enabled = cJSON_GetObjectItemCaseSensitive(payload, "enabled");
                }
                if (enabled == NULL) {
                    enabled = cJSON_GetObjectItemCaseSensitive(root, "enabled");
                }
                if (cJSON_IsBool(enabled)) {
                    binary_stream_enabled = cJSON_IsTrue(enabled);
                    emit_diag_state(binary_stream_enabled ? "binary-enabled" : "binary-disabled", "config.binary");
                }
                cJSON_Delete(root);
            }
            continue;
        }
        if (xQueueSend(command_queue, &msg, pdMS_TO_TICKS(20)) != pdTRUE) ESP_LOGW(TAG, "command queue overflow");
    }
}

static void bridge_logic_task(void *arg) {
    (void)arg;
    bridge_message_t msg = {0};
    while (true) {
        if (xQueueReceive(command_queue, &msg, pdMS_TO_TICKS(200)) == pdTRUE) {
            switch (msg.type) {
                case CMD_SCAN_START: emit_diag_command("scan.start", msg.device_mac); break;
                case CMD_SCAN_STOP: emit_diag_command("scan.stop", msg.device_mac); break;
                case CMD_DEVICE_CONNECT: emit_diag_command("device.connect", msg.device_mac); break;
                case CMD_DEVICE_DISCONNECT: emit_diag_command("device.disconnect", msg.device_mac); break;
                case CMD_STREAM_START: emit_diag_command("stream.start", msg.device_mac); break;
                case CMD_STREAM_STOP: emit_diag_command("stream.stop", msg.device_mac); break;
                case CMD_PING: emit_diag_command("ping", msg.device_mac); break;
                case CMD_DIAG_SNAPSHOT: emit_diag_command("diag.snapshot", msg.device_mac); break;
                case CMD_BOND_CLEAR: emit_diag_command("bond.clear", msg.device_mac); break;
                default: break;
            }
            switch (msg.type) {
                case CMD_SCAN_START: start_scan(); break;
                case CMD_SCAN_STOP:
                    stop_scan();
                    for (int i = 0; i < MAX_DEVICES; i++) {
                        if (deferred_connect_targets[i][0] != '\0') {
                            emit_error("CONNECT_DEFERRED_ABORTED", "scan stopped before connect");
                            deferred_connect_targets[i][0] = '\0';
                        }
                    }
                    break;
                case CMD_DEVICE_CONNECT: start_connect(msg.device_mac); break;
                case CMD_DEVICE_DISCONNECT: {
                    device_session_t *session = find_session_by_mac(msg.device_mac);
                    if (session != NULL) {
                        session->stream_enabled = false;
                        session->stream_started_us = 0;
                        disconnect_current(session);
                    }
                    set_led_state(LED_WAITING, "device-disconnect");
                    break;
                }
                case CMD_STREAM_START:
                {
                    device_session_t *session = find_session_by_mac(msg.device_mac);
                    if (session == NULL || session->conn_handle == BLE_HS_CONN_HANDLE_NONE || !session->services_ready) {
                        emit_error("NOT_CONNECTED", "stream.start requested before service ready");
                        break;
                    }
                    if (!session->encrypted) {
                        emit_error("NOT_ENCRYPTED", "stream.start requested before pairing complete");
                        break;
                    }
                    if (run_startup_sequence(session) != 0) {
                        emit_error("WRITE_ERROR", "startup sequence write failed");
                        emit_diag_alert("STARTUP_SEQUENCE_FAILED", "write sequence failed");
                        set_led_state(LED_ERROR, "startup-sequence-failed");
                        break;
                    }
                    session->stream_enabled = true;
                    session->stream_started_us = esp_timer_get_time();
                    session->last_packet_us = 0;
                    emit_diag_recovery("startup-sequence", "completed");
                    set_led_state(LED_STREAMING, "stream-started");
                    break;
                }
                case CMD_STREAM_STOP:
                {
                    device_session_t *session = find_session_by_mac(msg.device_mac);
                    if (session != NULL) {
                        session->stream_enabled = false;
                        session->stream_started_us = 0;
                    }
                    set_led_state(LED_CONNECTED, "stream-stopped");
                    break;
                }
                case CMD_PING: emit_pong_event(); break;
                case CMD_DIAG_SNAPSHOT: emit_diag_tick(); break;
                case CMD_BOND_CLEAR:
                    for (int i = 0; i < MAX_DEVICES; i++) {
                        if (sessions[i].in_use) disconnect_current(&sessions[i]);
                    }
                    vTaskDelay(pdMS_TO_TICKS(200));
                    {
                        int rc_unpair = ble_store_clear();
                        if (rc_unpair != 0) {
                            emit_diag_alert_rc("BOND_CLEAR_FAILED", rc_unpair, "ble_store_clear");
                        } else {
                            emit_diag_recovery("bond-cleared", "all peers removed");
                        }
                    }
                    break;
                default: emit_error("UNKNOWN_COMMAND", "unsupported command"); break;
            }
        }

        for (int i = 0; i < MAX_DEVICES; i++) {
            device_session_t *session = &sessions[i];
            if (!session->in_use) continue;

            if (session->security_initiate_pending && session->conn_handle != BLE_HS_CONN_HANDLE_NONE) {
                session->security_initiate_pending = false;
                vTaskDelay(pdMS_TO_TICKS(200));
                int rc_sec = ble_gap_security_initiate(session->conn_handle);
                if (rc_sec != 0) emit_diag_alert_rc("SECURITY_INIT_FAILED", rc_sec, "ble_gap_security_initiate");
            }

            if (session->reconnect_pending && session->conn_handle == BLE_HS_CONN_HANDLE_NONE && session->mac[0] != '\0') {
                uint64_t now = esp_timer_get_time();
                if (now >= session->reconnect_due_us) {
                    session->reconnect_pending = false;
                    start_connect(session->mac);
                }
            }

            if (session->stream_enabled && session->conn_handle != BLE_HS_CONN_HANDLE_NONE) {
                uint64_t now = esp_timer_get_time();
                uint64_t reference_us = session->last_packet_us != 0 ? session->last_packet_us : session->stream_started_us;
                if (reference_us != 0 && ((now - reference_us) / 1000) > 4000) {
                    if (session->last_packet_us == 0) {
                        emit_diag_alert("STREAM_NO_FIRST_PACKET_TIMEOUT", "no first notification over 4s");
                    }
                    emit_diag_alert("STREAM_SILENCE_TIMEOUT", "no notifications over 4s");
                    emit_diag_recovery("reconnect", "silence timeout");
                    session->stream_enabled = false;
                    session->stream_started_us = 0;
                    set_led_state(LED_ERROR, "stream-silence-timeout");
                    disconnect_current(session);
                }
            }
        }
        update_led_pattern();
        if ((esp_timer_get_time() % 5000000ULL) < 100000ULL) emit_diag_tick();
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

static void on_sync(void) {
    ble_ready = true;
    int rc = ble_hs_id_infer_auto(0, &own_addr_type);
    if (rc != 0) own_addr_type = BLE_OWN_ADDR_PUBLIC;
}

static void host_task(void *param) {
    (void)param;
    nimble_port_run();
    nimble_port_freertos_deinit();
}

void app_main(void) {
    esp_err_t nvs_rc = nvs_flash_init();
    if (nvs_rc == ESP_ERR_NVS_NO_FREE_PAGES || nvs_rc == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        ESP_ERROR_CHECK(nvs_flash_init());
    } else {
        ESP_ERROR_CHECK(nvs_rc);
    }

    setvbuf(stdout, NULL, _IOLBF, 0);

    command_queue = xQueueCreate(32, sizeof(bridge_message_t));
    serial_log_mutex = xSemaphoreCreateMutex();
    if (command_queue == NULL) {
        ESP_LOGE(TAG, "Failed to create command queue");
        return;
    }

    ESP_ERROR_CHECK(nimble_port_init());
    // Keep serial transport JSONL clean: NimBLE info logs break line-delimited JSON parsing.
    esp_log_level_set("NimBLE", ESP_LOG_WARN);
    ble_hs_cfg.sync_cb = on_sync;
    ble_hs_cfg.sm_bonding = 1;
    ble_hs_cfg.sm_mitm = 0;
    ble_hs_cfg.sm_sc = 1;
    ble_hs_cfg.sm_io_cap = BLE_HS_IO_DISPLAY_ONLY;
    ble_hs_cfg.sm_our_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_hs_cfg.store_status_cb = ble_store_util_status_rr;
    ble_store_config_init();
    ble_svc_gap_init();
    ble_svc_gatt_init();
    /* Prefer 2M PHY for higher throughput; peripheral negotiates fallback if unsupported */
    int rc_phy = ble_gap_set_prefered_default_le_phy(BLE_GAP_LE_PHY_2M_MASK, BLE_GAP_LE_PHY_2M_MASK);
    if (rc_phy != 0) emit_diag_alert_rc("PHY_DEFAULT_FAILED", rc_phy, "ble_gap_set_preferred_default_le_phy");
    /* Maximize data length for new connections (BLE 4.2+) */
    int rc_dle = ble_gap_write_sugg_def_data_len(251, 2120);
    if (rc_dle != 0) emit_diag_alert_rc("DLE_DEFAULT_FAILED", rc_dle, "ble_gap_write_sugg_def_data_len");
    nimble_port_freertos_init(host_task);

    led_strip_config_t strip_config = {
        .strip_gpio_num = 27,
        .max_leds = 1,
        .led_model = LED_MODEL_WS2812,
        .color_component_format = LED_STRIP_COLOR_COMPONENT_FMT_GRB,
        .flags = {.invert_out = false},
    };
    led_strip_rmt_config_t rmt_config = {
        .clk_src = RMT_CLK_SRC_DEFAULT,
        .resolution_hz = 10 * 1000 * 1000,
        .mem_block_symbols = 64,
        .flags = {.with_dma = false},
    };
    if (led_strip_new_rmt_device(&strip_config, &rmt_config, &led_strip) != ESP_OK) {
        ESP_LOGW(TAG, "RGB LED init failed");
    } else {
        set_led_state(LED_WAITING, "boot");
    }

    emit_ready_event();
    xTaskCreate(command_rx_task, "command_rx_task", 4096, NULL, 5, NULL);
    xTaskCreate(bridge_logic_task, "bridge_logic_task", 8192, NULL, 5, NULL);
}
