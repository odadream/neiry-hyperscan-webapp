#include "neiry_protocol.h"
#include <stdio.h>
#include <string.h>
#include <inttypes.h>
#include <stdarg.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_timer.h"

const uint8_t CMD_POWER_DOWN = 0x01;
const uint8_t CMD_GO_IDLE = 0x02;
const uint8_t CMD_START_SIGNAL = 0x03;
const uint8_t SETTINGS_PACKET[] = {
    0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01,
    0x03, 0x01, 0x01, 0x01, 0x01, 0x01
};
const size_t SETTINGS_PACKET_LEN = sizeof(SETTINGS_PACKET);

static SemaphoreHandle_t s_serial_log_mutex = NULL;
static uint32_t s_alerts_count = 0;
static uint32_t s_recoveries_count = 0;
static uint32_t s_sequence = 0;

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
