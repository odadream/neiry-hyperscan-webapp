#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <inttypes.h>

#include "esp_log.h"
#include "esp_timer.h"
#include "led_strip.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "nvs_flash.h"

#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "host/ble_gatt.h"
#include "host/util/util.h"
#include "os/os_mbuf.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

static const char *TAG = "neiry_bridge_fw";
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

static QueueHandle_t command_queue = NULL;
static char active_mac[32] = {0};
static uint16_t current_conn_handle = BLE_HS_CONN_HANDLE_NONE;
static bool ble_ready = false;
static bool scanning = false;
static bool stream_enabled = false;
static bool services_ready = false;
static uint8_t own_addr_type = BLE_OWN_ADDR_PUBLIC;
static ble_addr_t pending_connect_addr = {0};
static uint16_t write_handle = 0;
static uint16_t notify_handle = 0;
static uint16_t notify_cccd_handle = 0;
static uint32_t sequence = 0;
static uint64_t last_packet_us = 0;
static uint32_t reconnect_attempts = 0;
static uint32_t alerts_count = 0;
static uint32_t recoveries_count = 0;
static led_strip_handle_t led_strip = NULL;
static led_state_t led_state = LED_WAITING;
static uint64_t led_state_since_us = 0;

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

static void emit_ready_event(void) { printf("{\"type\":\"bridge.ready\",\"ts\":\"%" PRIu64 "\"}\n", esp_timer_get_time()); fflush(stdout); }
static void emit_pong_event(void) { printf("{\"type\":\"pong\",\"ts\":\"%" PRIu64 "\"}\n", esp_timer_get_time()); fflush(stdout); }
static void emit_device_connected(const char *mac) { printf("{\"type\":\"device.connected\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\"}\n", esp_timer_get_time(), mac); fflush(stdout); }
static void emit_device_disconnected(const char *mac) { printf("{\"type\":\"device.disconnected\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\"}\n", esp_timer_get_time(), mac); fflush(stdout); }

static void emit_error(const char *code, const char *message) {
    printf("{\"type\":\"error\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"code\":\"%s\",\"message\":\"%s\",\"retryable\":true}}\n", esp_timer_get_time(), code, message);
    fflush(stdout);
}

static void emit_diag_alert(const char *code, const char *message) {
    alerts_count++;
    printf("{\"type\":\"diag.alert\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"code\":\"%s\",\"message\":\"%s\"}}\n", esp_timer_get_time(), code, message);
    fflush(stdout);
}

static void emit_diag_recovery(const char *action, const char *reason) {
    recoveries_count++;
    printf("{\"type\":\"diag.recovery\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"action\":\"%s\",\"reason\":\"%s\",\"count\":%" PRIu32 "}}\n", esp_timer_get_time(), action, reason, recoveries_count);
    fflush(stdout);
}

static void emit_diag_tick(void) {
    uint64_t now = esp_timer_get_time();
    uint64_t silence_ms = last_packet_us == 0 ? 0 : (now - last_packet_us) / 1000;
    printf("{\"type\":\"diag.tick\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"reconnectAttempts\":%" PRIu32 ",\"alerts\":%" PRIu32 ",\"recoveries\":%" PRIu32 ",\"silenceMs\":%" PRIu64 ",\"servicesReady\":%s}}\n", now, reconnect_attempts, alerts_count, recoveries_count, silence_ms, services_ready ? "true" : "false");
    fflush(stdout);
}

static void emit_diag_state(const char *state, const char *reason) {
    printf("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"%s\",\"reason\":\"%s\"}}\n", esp_timer_get_time(), state, reason);
    fflush(stdout);
}

static void emit_diag_command(const char *command, const char *device_mac) {
    printf("{\"type\":\"diag.command\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"command\":\"%s\",\"deviceMac\":\"%s\"}}\n", esp_timer_get_time(), command, device_mac == NULL ? "" : device_mac);
    fflush(stdout);
}

static void led_apply_rgb(uint8_t r, uint8_t g, uint8_t b) {
    if (led_strip == NULL) return;
    (void)led_strip_set_pixel(led_strip, 0, r, g, b);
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
            led_apply_rgb(0, 0, 20);
            break;
        case LED_SCANNING:
            if ((elapsed_ms / 250) % 2 == 0) led_apply_rgb(20, 12, 0);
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

static void emit_scan_result_adv(const ble_addr_t *addr, int rssi, const char *name) {
    char mac[18] = {0};
    snprintf(mac, sizeof(mac), "%02x:%02x:%02x:%02x:%02x:%02x", addr->val[5], addr->val[4], addr->val[3], addr->val[2], addr->val[1], addr->val[0]);
    if (name == NULL || name[0] == '\0') name = "Unknown";
    printf("{\"type\":\"scan.result\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"mac\":\"%s\",\"name\":\"%s\",\"rssi\":%d}}\n", esp_timer_get_time(), mac, name, rssi);
    fflush(stdout);
}

static bool parse_mac_string(const char *mac_str, ble_addr_t *out_addr) {
    unsigned int b[6];
    if (sscanf(mac_str, "%02x:%02x:%02x:%02x:%02x:%02x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) return false;
    out_addr->type = BLE_ADDR_PUBLIC;
    out_addr->val[0] = (uint8_t)b[5];
    out_addr->val[1] = (uint8_t)b[4];
    out_addr->val[2] = (uint8_t)b[3];
    out_addr->val[3] = (uint8_t)b[2];
    out_addr->val[4] = (uint8_t)b[1];
    out_addr->val[5] = (uint8_t)b[0];
    return true;
}

static int gatt_write_done(uint16_t conn_handle, const struct ble_gatt_error *error, struct ble_gatt_attr *attr, void *arg) {
    (void)conn_handle; (void)attr; (void)arg;
    if (error->status != 0) emit_diag_alert("GATT_WRITE_FAILED", "write callback non-zero");
    return 0;
}

static int run_startup_sequence(void) {
    if (!services_ready || write_handle == 0) return -1;
    int rc = ble_gattc_write_flat(current_conn_handle, write_handle, &CMD_POWER_DOWN, 1, gatt_write_done, NULL);
    if (rc != 0) return rc;
    vTaskDelay(pdMS_TO_TICKS(1200));
    rc = ble_gattc_write_flat(current_conn_handle, write_handle, &CMD_GO_IDLE, 1, gatt_write_done, NULL);
    if (rc != 0) return rc;
    vTaskDelay(pdMS_TO_TICKS(50));
    rc = ble_gattc_write_flat(current_conn_handle, write_handle, SETTINGS_PACKET, sizeof(SETTINGS_PACKET), gatt_write_done, NULL);
    if (rc != 0) return rc;
    vTaskDelay(pdMS_TO_TICKS(50));
    return ble_gattc_write_flat(current_conn_handle, write_handle, &CMD_START_SIGNAL, 1, gatt_write_done, NULL);
}

static int dsc_discovery_cb(uint16_t conn_handle, const struct ble_gatt_error *error, uint16_t chr_val_handle, const struct ble_gatt_dsc *dsc, void *arg) {
    (void)conn_handle; (void)chr_val_handle; (void)arg;
    if (error->status == 0 && dsc != NULL) {
        if (dsc->uuid.u.type == BLE_UUID_TYPE_16) {
            const ble_uuid16_t *u = (const ble_uuid16_t *)&dsc->uuid;
            if (u->value == 0x2902) notify_cccd_handle = dsc->handle;
        }
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        services_ready = (write_handle != 0 && notify_handle != 0 && notify_cccd_handle != 0);
        if (!services_ready) return 0;
        uint8_t cccd[2] = {0x01, 0x00};
        int rc = ble_gattc_write_flat(current_conn_handle, notify_cccd_handle, cccd, sizeof(cccd), gatt_write_done, NULL);
        if (rc != 0) emit_diag_alert("CCCD_WRITE_FAILED", "failed to enable notify");
        return 0;
    }
    emit_diag_alert("DSC_DISCOVERY_FAILED", "descriptor discovery failed");
    return 0;
}

static int chr_discovery_cb(uint16_t conn_handle, const struct ble_gatt_error *error, const struct ble_gatt_chr *chr, void *arg) {
    (void)conn_handle; (void)arg;
    if (error->status == 0 && chr != NULL) {
        if (ble_uuid_cmp(&chr->uuid.u, &NEIRY_WRITE_UUID.u) == 0) write_handle = chr->val_handle;
        if (ble_uuid_cmp(&chr->uuid.u, &NEIRY_NOTIFY_UUID.u) == 0) notify_handle = chr->val_handle;
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        if (notify_handle != 0) {
            int rc = ble_gattc_disc_all_dscs(current_conn_handle, notify_handle, notify_handle + 20, dsc_discovery_cb, NULL);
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

static bridge_cmd_t parse_command_type(const char *line) {
    if (strstr(line, "\"type\":\"scan.start\"") != NULL) return CMD_SCAN_START;
    if (strstr(line, "\"type\":\"scan.stop\"") != NULL) return CMD_SCAN_STOP;
    if (strstr(line, "\"type\":\"device.connect\"") != NULL) return CMD_DEVICE_CONNECT;
    if (strstr(line, "\"type\":\"device.disconnect\"") != NULL) return CMD_DEVICE_DISCONNECT;
    if (strstr(line, "\"type\":\"stream.start\"") != NULL) return CMD_STREAM_START;
    if (strstr(line, "\"type\":\"stream.stop\"") != NULL) return CMD_STREAM_STOP;
    if (strstr(line, "\"type\":\"ping\"") != NULL) return CMD_PING;
    if (strstr(line, "\"type\":\"diag.snapshot\"") != NULL) return CMD_DIAG_SNAPSHOT;
    return CMD_UNKNOWN;
}

static void extract_device_mac(const char *line, char *output, size_t output_size) {
    const char *needle = "\"deviceMac\":\"";
    const char *start = strstr(line, needle);
    if (start == NULL) { output[0] = '\0'; return; }
    start += strlen(needle);
    const char *end = strchr(start, '"');
    if (end == NULL) { output[0] = '\0'; return; }
    size_t len = (size_t)(end - start);
    if (len >= output_size) len = output_size - 1;
    memcpy(output, start, len);
    output[len] = '\0';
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
                set_led_state(LED_FOUND, "scan-result");
            }
            return 0;
        }
        case BLE_GAP_EVENT_DISC_COMPLETE:
            scanning = false;
            return 0;
        case BLE_GAP_EVENT_CONNECT:
            if (event->connect.status == 0) {
                current_conn_handle = event->connect.conn_handle;
                reconnect_attempts = 0;
                write_handle = 0; notify_handle = 0; notify_cccd_handle = 0; services_ready = false;
                emit_device_connected(active_mac);
                set_led_state(LED_CONNECTED, "ble-connected");
                int rc = ble_gattc_disc_svc_by_uuid(current_conn_handle, &NEIRY_SERVICE_UUID.u, svc_discovery_cb, NULL);
                if (rc != 0) emit_diag_alert("SVC_DISCOVERY_START_FAILED", "cannot start service discovery");
            } else {
                reconnect_attempts++;
                emit_diag_alert("CONNECT_FAILED", "connect failed");
                emit_error("CONNECT_FAILED", "BLE connect failed");
                set_led_state(LED_ERROR, "connect-failed");
            }
            return 0;
        case BLE_GAP_EVENT_DISCONNECT:
            current_conn_handle = BLE_HS_CONN_HANDLE_NONE;
            stream_enabled = false;
            services_ready = false;
            emit_device_disconnected(active_mac);
            emit_diag_recovery("auto-reconnect", "disconnect");
            set_led_state(LED_WAITING, "disconnected");
            if (active_mac[0] != '\0') start_connect(active_mac);
            return 0;
        case BLE_GAP_EVENT_NOTIFY_RX: {
            if (!stream_enabled || event->notify_rx.om == NULL) return 0;
            uint16_t bytes = OS_MBUF_PKTLEN(event->notify_rx.om);
            if (bytes < 12) return 0;
            uint8_t raw[32] = {0};
            uint16_t to_copy = bytes < sizeof(raw) ? bytes : sizeof(raw);
            if (os_mbuf_copydata(event->notify_rx.om, 0, to_copy, raw) != 0) return 0;
            int32_t c0 = ((int32_t)raw[0] << 16) | ((int32_t)raw[1] << 8) | raw[2];
            int32_t c1 = ((int32_t)raw[3] << 16) | ((int32_t)raw[4] << 8) | raw[5];
            int32_t c2 = ((int32_t)raw[6] << 16) | ((int32_t)raw[7] << 8) | raw[8];
            int32_t c3 = ((int32_t)raw[9] << 16) | ((int32_t)raw[10] << 8) | raw[11];
            last_packet_us = esp_timer_get_time();
            printf("{\"type\":\"stream.packet\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\",\"payload\":{\"sequence\":%" PRIu32 ",\"sampleRate\":250,\"channels\":[%" PRId32 ",%" PRId32 ",%" PRId32 ",%" PRId32 "]}}\n", last_packet_us, active_mac, sequence++, c0, c1, c2, c3);
            fflush(stdout);
            return 0;
        }
        default:
            return 0;
    }
}

static void start_scan(void) {
    if (!ble_ready) { emit_error("BLE_NOT_READY", "nimble host is not synced"); return; }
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
    if (!is_known_mac(mac)) { emit_error("UNKNOWN_DEVICE", "device MAC is not in known lab registry"); return; }
    stop_scan();
    if (!parse_mac_string(mac, &pending_connect_addr)) { emit_error("BAD_MAC_FORMAT", "invalid MAC format"); return; }
    strncpy(active_mac, mac, sizeof(active_mac) - 1);
    int rc = ble_gap_connect(own_addr_type, &pending_connect_addr, 15000, NULL, gap_event_handler, NULL);
    if (rc != 0) {
        emit_error("CONNECT_START_FAILED", "ble_gap_connect failed");
        set_led_state(LED_ERROR, "connect-start-failed");
    }
}

static void disconnect_current(void) {
    if (current_conn_handle == BLE_HS_CONN_HANDLE_NONE) return;
    int rc = ble_gap_terminate(current_conn_handle, BLE_ERR_REM_USER_CONN_TERM);
    if (rc != 0) ESP_LOGW(TAG, "ble_gap_terminate rc=%d", rc);
}

static void command_rx_task(void *arg) {
    (void)arg;
    char line[256];
    while (true) {
        if (fgets(line, sizeof(line), stdin) == NULL) {
            vTaskDelay(pdMS_TO_TICKS(20));
            continue;
        }
        bridge_message_t msg = {0};
        msg.type = parse_command_type(line);
        extract_device_mac(line, msg.device_mac, sizeof(msg.device_mac));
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
                default: break;
            }
            switch (msg.type) {
                case CMD_SCAN_START: start_scan(); break;
                case CMD_SCAN_STOP: stop_scan(); break;
                case CMD_DEVICE_CONNECT: start_connect(msg.device_mac); break;
                case CMD_DEVICE_DISCONNECT: stream_enabled = false; disconnect_current(); set_led_state(LED_WAITING, "device-disconnect"); break;
                case CMD_STREAM_START:
                    if (current_conn_handle == BLE_HS_CONN_HANDLE_NONE || !services_ready) {
                        emit_error("NOT_CONNECTED", "stream.start requested before service ready");
                        break;
                    }
                    if (run_startup_sequence() != 0) {
                        emit_error("WRITE_ERROR", "startup sequence write failed");
                        emit_diag_alert("STARTUP_SEQUENCE_FAILED", "write sequence failed");
                        set_led_state(LED_ERROR, "startup-sequence-failed");
                        break;
                    }
                    stream_enabled = true;
                    emit_diag_recovery("startup-sequence", "completed");
                    set_led_state(LED_STREAMING, "stream-started");
                    break;
                case CMD_STREAM_STOP: stream_enabled = false; set_led_state(LED_CONNECTED, "stream-stopped"); break;
                case CMD_PING: emit_pong_event(); break;
                case CMD_DIAG_SNAPSHOT: emit_diag_tick(); break;
                default: emit_error("UNKNOWN_COMMAND", "unsupported command"); break;
            }
        }

        if (stream_enabled && current_conn_handle != BLE_HS_CONN_HANDLE_NONE && last_packet_us != 0) {
            uint64_t now = esp_timer_get_time();
            if (((now - last_packet_us) / 1000) > 4000) {
                emit_diag_alert("STREAM_SILENCE_TIMEOUT", "no notifications over 4s");
                emit_diag_recovery("reconnect", "silence timeout");
                stream_enabled = false;
                set_led_state(LED_ERROR, "stream-silence-timeout");
                disconnect_current();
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

    command_queue = xQueueCreate(32, sizeof(bridge_message_t));
    if (command_queue == NULL) {
        ESP_LOGE(TAG, "Failed to create command queue");
        return;
    }

    ESP_ERROR_CHECK(nimble_port_init());
    ble_hs_cfg.sync_cb = on_sync;
    ble_svc_gap_init();
    ble_svc_gatt_init();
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
