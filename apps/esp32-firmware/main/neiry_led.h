#ifndef NEIRY_LED_H
#define NEIRY_LED_H

#include "neiry_common.h"
#include "led_strip.h"

#ifdef __cplusplus
extern "C" {
#endif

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
