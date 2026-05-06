idf_component_register(
  SRCS "app_main.c" "neiry_protocol.c" "neiry_led.c"
  INCLUDE_DIRS "."
  REQUIRES bt nvs_flash led_strip esp_driver_rmt json
  PRIV_REQUIRES esp_app_format
)
