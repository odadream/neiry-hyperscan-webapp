#include "neiry_protocol.h"
#include "neiry_common.h"
#include <stdio.h>
#include <string.h>
#include <inttypes.h>
#include <stdarg.h>
#include <unistd.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_timer.h"

#define BINARY_PACKET_SIZE 112

extern const uint8_t CMD_POWER_DOWN = 0x01;
extern const uint8_t CMD_GO_IDLE = 0x02;
extern const uint8_t CMD_START_SIGNAL = 0x03;
extern const uint8_t SETTINGS_PACKET[] = {
    0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01,
    0x03, 0x01, 0x01, 0x01, 0x01, 0x01
};
extern const size_t SETTINGS_PACKET_LEN = sizeof(SETTINGS_PACKET);

static SemaphoreHandle_t s_serial_log_mutex = NULL;
static uint32_t s_alerts_count = 0;
static uint32_t s_recoveries_count = 0;
static uint32_t s_sequence = 0;
static bool s_stream_json_truncated_reported = false;

void neiry_protocol_init(void) {
    s_serial_log_mutex = xSemaphoreCreateMutex();
}

void emit_serial_json(const char *fmt, ...) {
    if (s_serial_log_mutex != NULL) {
        (void)xSemaphoreTake(s_serial_log_mutex, portMAX_DELAY);
    }
    va_list args;
    va_start(args, fmt);
    (void)vprintf(fmt, args);
    va_end(args);
    if (s_serial_log_mutex != NULL) {
        (void)xSemaphoreGive(s_serial_log_mutex);
    }
}

void emit_ready_event(void) {
    emit_serial_json("{\"type\":\"bridge.ready\",\"ts\":\"%" PRIu64 "\"}\n", esp_timer_get_time());
}

void emit_pong_event(void) {
    emit_serial_json("{\"type\":\"pong\",\"ts\":\"%" PRIu64 "\"}\n", esp_timer_get_time());
}

void emit_device_connected(const char *mac) {
    emit_serial_json("{\"type\":\"device.connected\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\"}\n",
                     esp_timer_get_time(), mac);
}

void emit_device_disconnected(const char *mac) {
    emit_serial_json("{\"type\":\"device.disconnected\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\"}\n",
                     esp_timer_get_time(), mac);
}

void emit_error(const char *code, const char *message) {
    emit_serial_json("{\"type\":\"error\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"code\":\"%s\",\"message\":\"%s\",\"retryable\":true}}\n",
                     esp_timer_get_time(), code, message);
}

void emit_diag_alert(const char *code, const char *message) {
    s_alerts_count++;
    emit_serial_json("{\"type\":\"diag.alert\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"code\":\"%s\",\"message\":\"%s\"}}\n",
                     esp_timer_get_time(), code, message);
}

void emit_diag_alert_rc(const char *code, int rc, const char *stage) {
    char msg[96];
    (void)snprintf(msg, sizeof(msg), "%s rc=%d", stage, rc);
    emit_diag_alert(code, msg);
}

void emit_diag_recovery(const char *action, const char *reason, uint32_t recoveries_count) {
    s_recoveries_count = recoveries_count;
    emit_serial_json("{\"type\":\"diag.recovery\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"action\":\"%s\",\"reason\":\"%s\",\"count\":%" PRIu32 "}}\n",
                     esp_timer_get_time(), action, reason, recoveries_count);
}

void emit_diag_tick(const char *mac, uint32_t reconnect_attempts, uint32_t alerts_count,
                    uint32_t recoveries_count, uint64_t silence_ms, bool services_ready) {
    emit_serial_json("{\"type\":\"diag.tick\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\",\"payload\":{\"reconnectAttempts\":%" PRIu32 ",\"alerts\":%" PRIu32 ",\"recoveries\":%" PRIu32 ",\"silenceMs\":%" PRIu64 ",\"servicesReady\":%s}}\n",
                     esp_timer_get_time(), mac, reconnect_attempts, alerts_count, recoveries_count, silence_ms,
                     services_ready ? "true" : "false");
}

void emit_diag_state(const char *state, const char *reason) {
    emit_serial_json("{\"type\":\"diag.state\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"state\":\"%s\",\"reason\":\"%s\"}}\n",
                     esp_timer_get_time(), state, reason);
}

void emit_diag_command(const char *command, const char *device_mac) {
    emit_serial_json("{\"type\":\"diag.command\",\"ts\":\"%" PRIu64 "\",\"payload\":{\"command\":\"%s\",\"deviceMac\":\"%s\"}}\n",
                     esp_timer_get_time(), command, device_mac == NULL ? "" : device_mac);
}

void neiry_alert_inc(void) { s_alerts_count++; }
void neiry_recovery_inc(void) { s_recoveries_count++; }
uint32_t neiry_alerts_get(void) { return s_alerts_count; }
uint32_t neiry_recoveries_get(void) { return s_recoveries_count; }
void neiry_sequence_inc(uint32_t by) { s_sequence += by; }
uint32_t neiry_sequence_get(void) { return s_sequence; }

static bool mac_str_to_bytes(const char *mac, uint8_t out[6]) {
    unsigned int b[6];
    if (sscanf(mac, "%x:%x:%x:%x:%x:%x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) return false;
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)b[i];
    return true;
}

void emit_stream_packet_binary(const char *mac, uint32_t seq, const int32_t *frames, int frame_count) {
    if (s_serial_log_mutex != NULL) {
        (void)xSemaphoreTake(s_serial_log_mutex, portMAX_DELAY);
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
    if (s_serial_log_mutex != NULL) {
        (void)xSemaphoreGive(s_serial_log_mutex);
    }
}

void emit_stream_packet_json(const char *mac, uint32_t seq, const int32_t *frames, int frame_count) {
    char buf[768];
    char *p = buf;
    int remaining = sizeof(buf);
    bool truncated = false;

#define APPEND_JSON_CHUNK(...)                                                                     \
    do {                                                                                           \
        int n = snprintf(p, remaining, __VA_ARGS__);                                               \
        if (n < 0) {                                                                               \
            truncated = true;                                                                      \
        } else if (n >= remaining) {                                                               \
            p += remaining > 0 ? (remaining - 1) : 0;                                              \
            remaining = 1;                                                                         \
            truncated = true;                                                                      \
        } else {                                                                                   \
            p += n;                                                                                \
            remaining -= n;                                                                        \
        }                                                                                          \
    } while (0)

    APPEND_JSON_CHUNK("{\"type\":\"stream.packet\",\"ts\":\"%" PRIu64 "\",\"deviceMac\":\"%s\",\"payload\":{\"sequence\":%" PRIu32 ",\"sampleRate\":250,\"frames\":[", esp_timer_get_time(), mac, seq);
    for (int i = 0; i < frame_count; i++) {
        APPEND_JSON_CHUNK("%s[%" PRId32 ",%" PRId32 ",%" PRId32 ",%" PRId32 "]",
            i > 0 ? "," : "",
            frames[i * 4 + 0], frames[i * 4 + 1], frames[i * 4 + 2], frames[i * 4 + 3]);
    }
    APPEND_JSON_CHUNK("]}}\n");

#undef APPEND_JSON_CHUNK

    if (truncated && !s_stream_json_truncated_reported) {
        s_stream_json_truncated_reported = true;
        emit_diag_alert("STREAM_JSON_TRUNCATED", "stream packet json was truncated");
    }
    emit_serial_json("%s", buf);
}
