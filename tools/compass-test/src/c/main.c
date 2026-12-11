// GV Kompastest — measures whether the Pebble Time 2 compass is usable for route
// navigation (Good Vibes Sports HUB, phase 3).
//
// Shows: an arrow pointing to magnetic north, the heading in degrees (clockwise),
// calibration status, and how many seconds it took to get valid and calibrated data.
// SELECT: freeze/unfreeze the reading (to compare with a phone compass).
// UP: reset the timers.

#include <pebble.h>

static Window *s_window;
static Layer *s_arrow_layer;
static TextLayer *s_heading_layer;
static TextLayer *s_status_layer;
static TextLayer *s_info_layer;

static CompassHeadingData s_data;
static bool s_has_data = false;
static bool s_frozen = false;
static int s_updates = 0;
static time_t s_start;
static int s_first_valid_s = -1;
static int s_calibrated_s = -1;

static char s_heading_buf[16];
static char s_info_buf[96];

static const char *cardinal(int deg) {
  static const char *names[] = {"N", "NO", "O", "ZO", "Z", "ZW", "W", "NW"};
  return names[((deg + 22) % 360) / 45];
}

static const char *status_text(CompassStatus st) {
  switch (st) {
    case CompassStatusUnavailable: return "Geen kompas";
    case CompassStatusDataInvalid: return "IJken: draai je pols";
    case CompassStatusCalibrating: return "IJken (bruikbaar)";
    case CompassStatusCalibrated:  return "Geijkt";
  }
  return "?";
}

// Clockwise heading in degrees, 0 = north
static int heading_deg(void) {
  int32_t cw = (TRIG_MAX_ANGLE - s_data.magnetic_heading) % TRIG_MAX_ANGLE;
  return (int)(cw * 360 / TRIG_MAX_ANGLE);
}

static void update_text(void) {
  if (!s_has_data) {
    text_layer_set_text(s_heading_layer, "--");
    text_layer_set_text(s_status_layer, "Wacht op kompas...");
  } else {
    int deg = heading_deg();
    if (s_data.compass_status == CompassStatusDataInvalid ||
        s_data.compass_status == CompassStatusUnavailable) {
      snprintf(s_heading_buf, sizeof(s_heading_buf), "--");
    } else {
      snprintf(s_heading_buf, sizeof(s_heading_buf), "%d° %s", deg, cardinal(deg));
    }
    text_layer_set_text(s_heading_layer, s_heading_buf);
    text_layer_set_text(s_status_layer, status_text(s_data.compass_status));
  }

  char valid[12], cal[12];
  if (s_first_valid_s >= 0) snprintf(valid, sizeof(valid), "%ds", s_first_valid_s);
  else snprintf(valid, sizeof(valid), "-");
  if (s_calibrated_s >= 0) snprintf(cal, sizeof(cal), "%ds", s_calibrated_s);
  else snprintf(cal, sizeof(cal), "-");
  snprintf(s_info_buf, sizeof(s_info_buf), "Bruikbaar na %s\nGeijkt na %s\nMetingen %d%s",
           valid, cal, s_updates, s_frozen ? "  BEVROREN" : "");
  text_layer_set_text(s_info_layer, s_info_buf);
}

static void compass_handler(CompassHeadingData data) {
  s_updates++;
  int elapsed = (int)(time(NULL) - s_start);
  if (s_first_valid_s < 0 && data.compass_status >= CompassStatusCalibrating) s_first_valid_s = elapsed;
  if (s_calibrated_s < 0 && data.compass_status == CompassStatusCalibrated) s_calibrated_s = elapsed;
  if (s_frozen) { update_text(); return; }
  s_data = data;
  s_has_data = true;
  update_text();
  layer_mark_dirty(s_arrow_layer);
}

// Arrow pointing to magnetic north, relative to the top of the watch
static void arrow_update_proc(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  GPoint c = grect_center_point(&b);
  int r = b.size.h / 2 - 4;

  graphics_context_set_stroke_color(ctx, GColorLightGray);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_circle(ctx, c, r);

  if (!s_has_data || s_data.compass_status == CompassStatusDataInvalid ||
      s_data.compass_status == CompassStatusUnavailable) return;

  // magnetic_heading grows counter-clockwise: north is at +heading on screen
  int32_t angle = s_data.magnetic_heading;
  GPoint tip  = { c.x + sin_lookup(angle) * (r - 4) / TRIG_MAX_RATIO,
                  c.y - cos_lookup(angle) * (r - 4) / TRIG_MAX_RATIO };
  GPoint left = { c.x + sin_lookup(angle + TRIG_MAX_ANGLE / 3) * (r / 2) / TRIG_MAX_RATIO,
                  c.y - cos_lookup(angle + TRIG_MAX_ANGLE / 3) * (r / 2) / TRIG_MAX_RATIO };
  GPoint right = { c.x + sin_lookup(angle - TRIG_MAX_ANGLE / 3) * (r / 2) / TRIG_MAX_RATIO,
                   c.y - cos_lookup(angle - TRIG_MAX_ANGLE / 3) * (r / 2) / TRIG_MAX_RATIO };
  GPoint pts[] = { tip, left, c, right };
  GPathInfo info = { .num_points = 4, .points = pts };
  GPath *path = gpath_create(&info);
  graphics_context_set_fill_color(ctx, s_frozen ? GColorDarkGray : GColorOrange);
  gpath_draw_filled(ctx, path);
  gpath_destroy(path);
}

static void select_click(ClickRecognizerRef rec, void *ctx) {
  s_frozen = !s_frozen;
  update_text();
  layer_mark_dirty(s_arrow_layer);
}

static void up_click(ClickRecognizerRef rec, void *ctx) {
  s_start = time(NULL);
  s_first_valid_s = -1;
  s_calibrated_s = -1;
  s_updates = 0;
  update_text();
}

static void click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click);
  window_single_click_subscribe(BUTTON_ID_UP, up_click);
}

static TextLayer *make_text(Layer *root, GRect frame, const char *font) {
  TextLayer *t = text_layer_create(frame);
  text_layer_set_background_color(t, GColorClear);
  text_layer_set_text_color(t, GColorBlack);
  text_layer_set_font(t, fonts_get_system_font(font));
  text_layer_set_text_alignment(t, GTextAlignmentCenter);
  layer_add_child(root, text_layer_get_layer(t));
  return t;
}

static void window_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  window_set_background_color(w, GColorWhite);

  s_arrow_layer = layer_create(GRect((b.size.w - 100) / 2, 4, 100, 100));
  layer_set_update_proc(s_arrow_layer, arrow_update_proc);
  layer_add_child(root, s_arrow_layer);

  s_heading_layer = make_text(root, GRect(0, 104, b.size.w, 36), FONT_KEY_GOTHIC_28_BOLD);
  s_status_layer  = make_text(root, GRect(0, 138, b.size.w, 26), FONT_KEY_GOTHIC_18_BOLD);
  s_info_layer    = make_text(root, GRect(0, 164, b.size.w, 64), FONT_KEY_GOTHIC_18);
  update_text();
}

static void window_unload(Window *w) {
  layer_destroy(s_arrow_layer);
  text_layer_destroy(s_heading_layer);
  text_layer_destroy(s_status_layer);
  text_layer_destroy(s_info_layer);
}

int main(void) {
  s_start = time(NULL);
  s_window = window_create();
  window_set_click_config_provider(s_window, click_config);
  window_set_window_handlers(s_window, (WindowHandlers){ .load = window_load, .unload = window_unload });
  window_stack_push(s_window, true);

  compass_service_set_heading_filter(TRIG_MAX_ANGLE / 360);
  compass_service_subscribe(compass_handler);

  app_event_loop();

  compass_service_unsubscribe();
  window_destroy(s_window);
}
