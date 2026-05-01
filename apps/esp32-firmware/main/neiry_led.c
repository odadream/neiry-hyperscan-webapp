#include "neiry_led.h"
#include "esp_timer.h"

static const uint8_t LED_BRIGHTNESS_SCALE_PERCENT = 25;

static led_strip_handle_t s_led_strip = NULL;
static sys_state_t s_sys_state = SYS_IDLE;
static uint64_t s_sys_state_since_us = 0;
static uint32_t s_rainbow_phase = 0;

typedef struct {
    uint8_t r, g, b;
    bool pulse;
    uint16_t pulse_period_ms;
} led_pattern_t;

static const led_pattern_t PATTERNS[SYS_STATE_COUNT] = {
    [SYS_IDLE]         = {0,   4,  16,  false, 0},
    [SYS_SCANNING]     = {24, 12,  0,   true,  500},
    [SYS_FOUND]        = {0,  24,  24,  true,  150},
    [SYS_CONNECTING]   = {16, 16,  16,  true,  300},
    [SYS_CONNECTED_1]  = {0,  24,  0,   false, 0},
    [SYS_CONNECTED_2]  = {0,  24,  0,   true,  1000},
    [SYS_CONNECTED_3]  = {0,  24,  0,   true,  500},
    [SYS_STREAMING_1]  = {0,  40,  0,   true,  600},
    [SYS_STREAMING_2]  = {0,  40,  0,   true,  400},
    [SYS_STREAMING_3]  = {0,  0,   0,   false, 0},
    [SYS_MIXED_SCAN_1] = {32, 32,  0,   true,  600},
    [SYS_MIXED_SCAN_2] = {24, 32,  0,   true,  400},
    [SYS_MIXED_CONN_1] = {32, 24,  0,   true,  600},
    [SYS_ERROR]        = {40, 0,   0,   true,  300},
    [SYS_RECOVERING]   = {40, 20,  0,   true,  800},
};

static const led_pattern_t FLASH_PATTERNS[FLASH_EVENT_COUNT] = {
    [FLASH_NONE]         = {0,  0,  0},
    [FLASH_FOUND]        = {24, 24, 24},
    [FLASH_CONNECTED]    = {0,  64, 0},
    [FLASH_STREAMING]    = {0,  80, 0},
    [FLASH_DISCONNECTED] = {64, 0,  0},
    [FLASH_ERROR]        = {80, 0,  0},
    [FLASH_RECOVERY]     = {64, 32, 0},
};

typedef struct {
    flash_event_t event;
    uint64_t started_us;
    uint16_t duration_ms;
} led_flash_t;

static led_flash_t s_current_flash = {FLASH_NONE, 0, 0};

void neiry_led_init(led_strip_handle_t strip) {
    s_led_strip = strip;
}

void neiry_led_set_state(sys_state_t state) {
    if (state != s_sys_state) {
        s_sys_state = state;
        s_sys_state_since_us = esp_timer_get_time();
    }
}

sys_state_t neiry_led_get_state(void) {
    return s_sys_state;
}

static void led_apply_rgb(uint8_t r, uint8_t g, uint8_t b) {
    if (s_led_strip == NULL) return;
    uint8_t rs = (uint8_t)((r * LED_BRIGHTNESS_SCALE_PERCENT) / 100);
    uint8_t gs = (uint8_t)((g * LED_BRIGHTNESS_SCALE_PERCENT) / 100);
    uint8_t bs = (uint8_t)((b * LED_BRIGHTNESS_SCALE_PERCENT) / 100);
    (void)led_strip_set_pixel(s_led_strip, 0, rs, gs, bs);
    (void)led_strip_refresh(s_led_strip);
}

static void get_rainbow_color(uint8_t phase, uint8_t *r, uint8_t *g, uint8_t *b) {
    uint8_t pos = phase % 85;
    uint8_t inv = 84 - pos;
    if (phase < 85) {
        *r = (uint8_t)((inv * 48) / 84);
        *g = (uint8_t)((pos * 48) / 84);
        *b = 0;
    } else if (phase < 170) {
        *r = 0;
        *g = (uint8_t)((inv * 48) / 84);
        *b = (uint8_t)((pos * 48) / 84);
    } else {
        *r = (uint8_t)((pos * 48) / 84);
        *g = 0;
        *b = (uint8_t)((inv * 48) / 84);
    }
}

static uint8_t pulse_intensity(uint16_t period_ms, uint64_t elapsed_ms) {
    uint32_t half = period_ms / 2;
    uint32_t phase = (uint32_t)(elapsed_ms % period_ms);
    if (phase < half) {
        return (uint8_t)(32 + (223U * phase) / half);
    } else {
        return (uint8_t)(32 + (223U * (period_ms - phase)) / half);
    }
}

void led_flash_event(flash_event_t event, uint16_t duration_ms) {
    if (event >= FLASH_EVENT_COUNT || event == FLASH_NONE) return;
    s_current_flash.event = event;
    s_current_flash.started_us = esp_timer_get_time();
    s_current_flash.duration_ms = duration_ms;
}

void update_led_pattern(void) {
    if (s_led_strip == NULL) return;
    uint64_t now = esp_timer_get_time();

    /* Flash event takes priority */
    if (s_current_flash.event != FLASH_NONE) {
        uint64_t flash_elapsed_ms = (now - s_current_flash.started_us) / 1000;
        if (flash_elapsed_ms < s_current_flash.duration_ms) {
            const led_pattern_t *fp = &FLASH_PATTERNS[s_current_flash.event];
            led_apply_rgb(fp->r, fp->g, fp->b);
            return;
        }
        s_current_flash.event = FLASH_NONE;
    }

    const led_pattern_t *p = &PATTERNS[s_sys_state];
    uint8_t r = p->r, g = p->g, b = p->b;

    if (s_sys_state == SYS_STREAMING_3) {
        s_rainbow_phase = (s_rainbow_phase + 2) & 0xFF;
        get_rainbow_color((uint8_t)s_rainbow_phase, &r, &g, &b);
    } else if (p->pulse && p->pulse_period_ms > 0) {
        uint64_t elapsed_ms = (now - s_sys_state_since_us) / 1000;
        uint8_t intensity = pulse_intensity(p->pulse_period_ms, elapsed_ms);
        r = (uint8_t)((p->r * intensity) / 255);
        g = (uint8_t)((p->g * intensity) / 255);
        b = (uint8_t)((p->b * intensity) / 255);
    }

    led_apply_rgb(r, g, b);
}

const char *sys_state_name(sys_state_t state) {
    switch (state) {
        case SYS_IDLE: return "idle";
        case SYS_SCANNING: return "scanning";
        case SYS_FOUND: return "found";
        case SYS_CONNECTING: return "connecting";
        case SYS_CONNECTED_1: return "connected-1";
        case SYS_CONNECTED_2: return "connected-2";
        case SYS_CONNECTED_3: return "connected-3";
        case SYS_STREAMING_1: return "streaming-1";
        case SYS_STREAMING_2: return "streaming-2";
        case SYS_STREAMING_3: return "streaming-3";
        case SYS_MIXED_SCAN_1: return "mixed-scan-1";
        case SYS_MIXED_SCAN_2: return "mixed-scan-2";
        case SYS_MIXED_CONN_1: return "mixed-conn-1";
        case SYS_ERROR: return "error";
        case SYS_RECOVERING: return "recovering";
        default: return "unknown";
    }
}
