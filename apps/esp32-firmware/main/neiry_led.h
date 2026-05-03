#ifndef NEIRY_LED_H
#define NEIRY_LED_H

#include <stdint.h>
#include <stdbool.h>
#include "led_strip.h"

#ifdef __cplusplus
extern "C" {
#endif

/* LED v2.0 state machine. See docs/ops/esp32-led-indication.md */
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

void neiry_led_init(led_strip_handle_t strip);
void neiry_led_set_state(sys_state_t state);
sys_state_t neiry_led_get_state(void);
void led_flash_event(flash_event_t event, uint16_t duration_ms);
void update_led_pattern(void);
const char *sys_state_name(sys_state_t state);

#ifdef __cplusplus
}
#endif

#endif /* NEIRY_LED_H */
