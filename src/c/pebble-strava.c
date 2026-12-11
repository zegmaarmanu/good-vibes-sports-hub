#include <pebble.h>

// === Action / sport / upload constants ===

#define CMD_START   0
#define CMD_STOP    1
#define CMD_PAUSE   2
#define CMD_RESUME  3
#define CMD_STATUS  4  // watch -> phone: "what's the current workout status?"
#define CMD_CANCEL  5  // watch -> phone: discard in-progress workout, no GPX

// STATUS_STATE values (phone -> watch, response to CMD_STATUS)
#define STATUS_NONE   0
#define STATUS_ACTIVE 1
#define STATUS_PAUSED 2

#define PERSIST_KEY_URL          1
#define PERSIST_KEY_SECRET       2
#define PERSIST_KEY_HR_CYCLING   3  // was global HR_INTERVAL — migrates naturally
#define PERSIST_KEY_HR_RUNNING   4
#define PERSIST_KEY_HR_WALKING   5
#define PERSIST_KEY_GPS_ACCURACY  6
#define PERSIST_KEY_UNITS         7
#define PERSIST_KEY_SUBFOLDER     8

#define SPORT_CYCLING 0
#define SPORT_RUNNING 1
#define SPORT_WALKING 2

#define UPLOAD_PENDING 0
#define UPLOAD_SUCCESS 1
#define UPLOAD_ERROR   2

#define WORKER_UNKNOWN 0
#define WORKER_OK      1
#define WORKER_ERROR   2
#define WORKER_NONE    3  // no worker configured

// NAV_STATE values (phone -> watch). The phone computes the route guidance;
// the watch only shows it and turns the arrow with the compass.
#define NAV_NONE      0
#define NAV_ON_ROUTE  1
#define NAV_OFF_ROUTE 2
#define NAV_FINISHED  3

// Palette (DESIGN.md): black background, white text, lime accent. Grey only for hints.
#define C_BG      GColorBlack
#define C_FG      GColorWhite
#define C_ACCENT  GColorSpringBud   // lime, #AAFF00
#define C_DIM     GColorLightGray   // secondary text and button hints
#define C_FAINT   GColorDarkGray    // disabled

#define NAV_TURN_WARN_M 60
#define NAV_MAP_M       250  // metres from the rider to the top of the map
#define NAV_PATH_MAX    40   // points in the route piece sent by the phone   // vibrate once when the next turn comes within this distance

// === App state ===

typedef enum {
  STATE_SELECT,
  STATE_ACTIVE,
  STATE_PAUSED,
  STATE_UPLOADING,
  STATE_DONE,
} AppState;

static AppState s_state = STATE_SELECT;
static int      s_sport = SPORT_CYCLING;

// Elapsed time: offset accumulates completed active segments; seg_start is the
// wall-clock time the current segment began. get_elapsed() combines both live.
static uint32_t s_elapsed_offset = 0;
static time_t   s_seg_start      = 0;

static uint32_t s_distance_m = 0;
static uint32_t s_speed_cms  = 0;  // centimeters/sec from phone GPS
static int16_t  s_hr_bpm     = 0;
static bool     s_gps_fix      = false;
static int8_t   s_worker_status = WORKER_NONE;  // hide W until worker explicitly confirmed

static bool      s_up_armed   = false;
static AppTimer *s_up_timer         = NULL;
static AppTimer *s_upload_done_timer = NULL;

// HR: per-sport send interval; GPS accuracy threshold; units flag
static int     s_hr_interval_s[3] = {5, 5, 15};  // cycling / running / walking defaults
static int     s_hr_tick_count    = 0;
static int16_t s_last_sent_hr     = -1;
static int     s_gps_accuracy     = 25;  // meters — relayed to Android on CMD_START
static bool    s_imperial         = false;

// === Windows & layers ===

static Window    *s_select_win;
static TextLayer *s_sel_title;
static TextLayer *s_sel_sport;
static TextLayer *s_sel_up_hint;
static TextLayer *s_sel_sel_hint;
static TextLayer *s_sel_dn_hint;
static TextLayer *s_sel_gps;
static GFont      s_icon_font_14;

static Window    *s_workout_win;
static TextLayer *s_wk_time;
static TextLayer *s_wk_dist;
static TextLayer *s_wk_speed;
static TextLayer *s_wk_bpm;
static TextLayer *s_wk_status;
static TextLayer *s_wk_up_hint;
static TextLayer *s_wk_sel_hint;
static TextLayer *s_wk_back_hint;

// Navigation window (phase 3)
static Window    *s_nav_win;
static Layer     *s_nav_map;
static TextLayer *s_nav_top;
static TextLayer *s_nav_dist;
static TextLayer *s_nav_info;
static TextLayer *s_wk_down_hint;

static int  s_nav_state     = NAV_NONE;
static int  s_nav_bearing   = 0;     // absolute direction to steer to, degrees from north
static int  s_nav_dist_turn = -1;    // metres to the next turn, -1 = none ahead
static int  s_nav_turn_dir  = 0;     // -1 left, +1 right
static int  s_nav_dist_end  = 0;
static int  s_nav_off_dist  = 0;
static int  s_nav_course    = -1;    // GPS course from the phone, -1 = unknown (standing still)
static int  s_compass_deg   = -1;    // heading the watch top points to, -1 = no usable compass
static bool s_compass_on    = false;
static char s_nav_name[25]  = "";
static int16_t s_nav_path[NAV_PATH_MAX * 2];   // x east, y north, metres from the rider
static int  s_nav_path_n    = 0;
static char s_nav_top_buf[32];
static char s_nav_dist_buf[20];
static char s_nav_info_buf[40];

// Persistent display buffers (TextLayer holds pointer, not a copy)
static char s_sel_sport_buf[16];
static char s_sel_gps_buf[24];
static char s_wk_time_buf[16];
static char s_wk_dist_buf[20];
static char s_wk_speed_buf[24];
static char s_wk_bpm_buf[16];
static char s_wk_status_buf[40];

// === Formatting ===

static void fmt_time(char *buf, size_t n, uint32_t secs) {
  unsigned long h = secs / 3600;
  unsigned long m = (secs % 3600) / 60;
  unsigned long s = secs % 60;
  if (h > 0) snprintf(buf, n, "%lu:%02lu:%02lu", h, m, s);
  else        snprintf(buf, n, "%02lu:%02lu", m, s);
}

static void fmt_dist(char *buf, size_t n, uint32_t m) {
  if (!s_imperial) {
    if (m < 1000) {
      snprintf(buf, n, "%lu m", (unsigned long)m);
    } else {
      unsigned long km  = m / 1000;
      unsigned long dec = (m % 1000) / 10;
      snprintf(buf, n, "%lu.%02lu km", km, dec);
    }
  } else {
    if (m < 1609) {
      unsigned long ft = (unsigned long)m * 5000 / 1524;  // m → feet
      snprintf(buf, n, "%lu ft", ft);
    } else {
      unsigned long mi  = m / 1609;
      unsigned long dec = (m % 1609) * 100 / 1609;
      snprintf(buf, n, "%lu.%02lu mi", mi, dec);
    }
  }
}

static void fmt_speed(char *buf, size_t n, uint32_t cms, int sport) {
  if (sport == SPORT_CYCLING) {
    if (!s_imperial) {
      if (cms < 10) { snprintf(buf, n, "0.0 km/h"); return; }
      unsigned long i = (cms * 36) / 1000;
      unsigned long d = ((cms * 36) % 1000) / 10;
      snprintf(buf, n, "%lu.%02lu km/h", i, d);
    } else {
      if (cms < 10) { snprintf(buf, n, "0.0 mph"); return; }
      unsigned long i = (cms * 36) / 1609;
      unsigned long d = ((cms * 36) % 1609) * 100 / 1609;
      snprintf(buf, n, "%lu.%02lu mph", i, d);
    }
  } else {
    if (!s_imperial) {
      if (cms < 10) { snprintf(buf, n, "--:-- /km"); return; }
      unsigned long spk = 100000 / cms;
      snprintf(buf, n, "%lu:%02lu /km", spk / 60, spk % 60);
    } else {
      if (cms < 10) { snprintf(buf, n, "--:-- /mi"); return; }
      unsigned long spm = 160934 / cms;
      snprintf(buf, n, "%lu:%02lu /mi", spm / 60, spm % 60);
    }
  }
}

static uint32_t get_elapsed(void) {
  if (s_state == STATE_ACTIVE)
    return s_elapsed_offset + (uint32_t)(time(NULL) - s_seg_start);
  return s_elapsed_offset;
}

// Forward declarations
static void update_workout_display(void);
static void prv_update_gps_label(void);
static void prv_send_creds(void);
static void action_cancel(void);
static void prv_reset_workout_state(void);
static void prv_upload_done_cb(void *ctx);
static void start_timer(void);
static void update_nav_display(void);
static void prv_nav_apply(DictionaryIterator *iter);

// === AppMessage ===

static void prv_inbox_received(DictionaryIterator *iter, void *ctx) {
  Tuple *t;
  bool gps_updated = false;

  t = dict_find(iter, MESSAGE_KEY_GPS_DISTANCE);
  if (t) {
    uint32_t d = (uint32_t)t->value->int32;
    if (d != s_distance_m) { s_distance_m = d; gps_updated = true; }
  }

  t = dict_find(iter, MESSAGE_KEY_GPS_SPEED);
  if (t) {
    uint32_t spd = (uint32_t)t->value->int32;
    if (spd != s_speed_cms) { s_speed_cms = spd; gps_updated = true; }
  }

  t = dict_find(iter, MESSAGE_KEY_GPS_HAS_FIX);
  if (t) {
    bool fix = (bool)t->value->int8;
    if (fix != s_gps_fix) { s_gps_fix = fix; gps_updated = true; }
  }

  // Refresh whichever window is visible on GPS update
  if (gps_updated) {
    Window *top = window_stack_get_top_window();
    if (top == s_workout_win) update_workout_display();
    else if (top == s_select_win && s_sel_gps) prv_update_gps_label();
  }

  prv_nav_apply(iter);

  // Response to our CMD_STATUS request (sent at app launch): restores an
  // in-progress workout that kept running in the background while the app
  // was closed. GPS_DISTANCE/GPS_SPEED/GPS_HAS_FIX were already applied above
  // if present in this same message.
  t = dict_find(iter, MESSAGE_KEY_STATUS_STATE);
  if (t) {
    int state = (int)t->value->int8;
    if (state == STATUS_ACTIVE || state == STATUS_PAUSED) {
      Tuple *sport_t   = dict_find(iter, MESSAGE_KEY_CMD_SPORT);
      Tuple *elapsed_t = dict_find(iter, MESSAGE_KEY_STATUS_ELAPSED);
      Tuple *hr_t      = dict_find(iter, MESSAGE_KEY_HR_BPM);

      if (sport_t) s_sport = sport_t->value->int8;
      s_elapsed_offset = elapsed_t ? (uint32_t)elapsed_t->value->int32 : 0;
      if (hr_t) s_hr_bpm = hr_t->value->int16;

      s_state     = (state == STATUS_ACTIVE) ? STATE_ACTIVE : STATE_PAUSED;
      s_seg_start = time(NULL);

      APP_LOG(APP_LOG_LEVEL_INFO, "Resumed in-progress workout: state=%d elapsed=%lus",
              (int)s_state, (unsigned long)s_elapsed_offset);

      if (window_stack_get_top_window() != s_workout_win) {
        window_stack_push(s_workout_win, false);
      } else {
        update_workout_display();
      }
      if (s_state == STATE_ACTIVE) start_timer();
    }
  }

  // Credential storage: JS sends creds after config save; watch persists them.
  // On fresh install, JS sends CRED_REQUEST and watch sends them back.
  t = dict_find(iter, MESSAGE_KEY_CRED_URL);
  if (t) persist_write_string(PERSIST_KEY_URL, t->value->cstring);
  t = dict_find(iter, MESSAGE_KEY_CRED_SECRET);
  if (t) persist_write_string(PERSIST_KEY_SECRET, t->value->cstring);
  t = dict_find(iter, MESSAGE_KEY_CRED_REQUEST);
  if (t) prv_send_creds();

  t = dict_find(iter, MESSAGE_KEY_WORKER_STATUS);
  if (t) {
    s_worker_status = t->value->int8;
    if (window_stack_get_top_window() == s_select_win && s_sel_gps) prv_update_gps_label();
  }

  t = dict_find(iter, MESSAGE_KEY_SETTINGS_HR_INTERVAL_CYCLING);
  if (t) {
    int iv = (int)t->value->int8;
    if (iv >= 1 && iv <= 30) { s_hr_interval_s[SPORT_CYCLING] = iv; persist_write_int(PERSIST_KEY_HR_CYCLING, iv); }
  }
  t = dict_find(iter, MESSAGE_KEY_SETTINGS_HR_INTERVAL_RUNNING);
  if (t) {
    int iv = (int)t->value->int8;
    if (iv >= 1 && iv <= 30) { s_hr_interval_s[SPORT_RUNNING] = iv; persist_write_int(PERSIST_KEY_HR_RUNNING, iv); }
  }
  t = dict_find(iter, MESSAGE_KEY_SETTINGS_HR_INTERVAL_WALKING);
  if (t) {
    int iv = (int)t->value->int8;
    if (iv >= 1 && iv <= 30) { s_hr_interval_s[SPORT_WALKING] = iv; persist_write_int(PERSIST_KEY_HR_WALKING, iv); }
  }
  t = dict_find(iter, MESSAGE_KEY_SETTINGS_GPS_ACCURACY);
  if (t) {
    int acc = (int)t->value->int8;
    if (acc == 15 || acc == 25 || acc == 50) { s_gps_accuracy = acc; persist_write_int(PERSIST_KEY_GPS_ACCURACY, acc); }
  }
  t = dict_find(iter, MESSAGE_KEY_SETTINGS_UNITS);
  if (t) {
    s_imperial = (t->value->int8 == 1);
    persist_write_int(PERSIST_KEY_UNITS, s_imperial ? 1 : 0);
  }
  t = dict_find(iter, MESSAGE_KEY_SETTINGS_DOWNLOAD_SUBFOLDER);
  if (t) persist_write_string(PERSIST_KEY_SUBFOLDER, t->value->cstring);

  t = dict_find(iter, MESSAGE_KEY_UPLOAD_STATUS);
  if (t) {
    int status = (int)t->value->int8;
    if (status == UPLOAD_SUCCESS) {
      s_state = STATE_DONE;
      snprintf(s_wk_status_buf, sizeof(s_wk_status_buf), "Saved!");
      APP_LOG(APP_LOG_LEVEL_INFO, "Upload succeeded");
      vibes_double_pulse();
      if (s_upload_done_timer) app_timer_cancel(s_upload_done_timer);
      s_upload_done_timer = app_timer_register(2500, prv_upload_done_cb, NULL);
    } else if (status == UPLOAD_ERROR) {
      s_state = STATE_DONE;
      Tuple *msg = dict_find(iter, MESSAGE_KEY_UPLOAD_MSG);
      if (msg) snprintf(s_wk_status_buf, sizeof(s_wk_status_buf), "Error: %.28s", msg->value->cstring);
      else     snprintf(s_wk_status_buf, sizeof(s_wk_status_buf), "Upload failed");
      APP_LOG(APP_LOG_LEVEL_ERROR, "Upload error: %s", s_wk_status_buf);
      vibes_long_pulse();
    }
    if (s_workout_win == window_stack_get_top_window()) {
      update_workout_display();
    }
  } else {
    // Standalone UPLOAD_MSG (no UPLOAD_STATUS): JS diagnostic shown on select screen
    Tuple *msg = dict_find(iter, MESSAGE_KEY_UPLOAD_MSG);
    if (msg && s_sel_gps && window_stack_get_top_window() == s_select_win) {
      snprintf(s_sel_gps_buf, sizeof(s_sel_gps_buf), "%.22s", msg->value->cstring);
      text_layer_set_text(s_sel_gps, s_sel_gps_buf);
      text_layer_set_text_color(s_sel_gps, C_DIM);
    }
  }
}

static void prv_send_creds(void) {
  char url[128]       = {0};
  char secret[64]     = {0};
  char subfolder[64]  = {0};
  if (!persist_read_string(PERSIST_KEY_URL,    url,    sizeof(url))    ||
      !persist_read_string(PERSIST_KEY_SECRET, secret, sizeof(secret)) ||
      url[0] == '\0') return;
  persist_read_string(PERSIST_KEY_SUBFOLDER, subfolder, sizeof(subfolder));
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return;
  dict_write_cstring(iter, MESSAGE_KEY_CRED_URL,    url);
  dict_write_cstring(iter, MESSAGE_KEY_CRED_SECRET, secret);
  if (subfolder[0] != '\0')
    dict_write_cstring(iter, MESSAGE_KEY_SETTINGS_DOWNLOAD_SUBFOLDER, subfolder);
  app_message_outbox_send();
}

static void prv_send_cmd(int action) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return;
  dict_write_int8(iter, MESSAGE_KEY_CMD_ACTION, (int8_t)action);
  if (action == CMD_START) {
    dict_write_int8(iter, MESSAGE_KEY_CMD_SPORT,            (int8_t)s_sport);
    dict_write_int8(iter, MESSAGE_KEY_SETTINGS_GPS_ACCURACY,(int8_t)s_gps_accuracy);
    dict_write_int8(iter, MESSAGE_KEY_SETTINGS_UNITS,       s_imperial ? 1 : 0);
  }
  app_message_outbox_send();
}

static void prv_send_hr(void) {
  if (s_hr_bpm <= 0 || s_hr_bpm == s_last_sent_hr) return;
  s_last_sent_hr = s_hr_bpm;
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return;
  dict_write_int16(iter, MESSAGE_KEY_HR_BPM, s_hr_bpm);
  app_message_outbox_send();
}

// === HR reading ===

static void prv_read_hr(void) {
  time_t now = time(NULL);
  HealthServiceAccessibilityMask mask =
    health_service_metric_accessible(HealthMetricHeartRateBPM, now, now);
  if (mask & HealthServiceAccessibilityMaskAvailable) {
    HealthValue hr = health_service_peek_current_value(HealthMetricHeartRateBPM);
    if (hr > 0) s_hr_bpm = (int16_t)hr;
  }
}

// === Workout display ===

static void update_workout_display(void) {
  fmt_time(s_wk_time_buf,   sizeof(s_wk_time_buf),  get_elapsed());
  fmt_dist(s_wk_dist_buf,   sizeof(s_wk_dist_buf),  s_distance_m);
  fmt_speed(s_wk_speed_buf, sizeof(s_wk_speed_buf), s_speed_cms, s_sport);

  if (s_hr_bpm > 0) snprintf(s_wk_bpm_buf, sizeof(s_wk_bpm_buf), "%d bpm", s_hr_bpm);
  else              snprintf(s_wk_bpm_buf, sizeof(s_wk_bpm_buf), "-- bpm");

  // Status row: HRM/GPS icons normally; state messages override when needed.
  // STATE_DONE: leave s_wk_status_buf as-is (set by inbox handler with result).
  if (s_state == STATE_UPLOADING) {
    snprintf(s_wk_status_buf, sizeof(s_wk_status_buf), "Sending GPX email...");
  } else if (s_state != STATE_DONE) {
    snprintf(s_wk_status_buf, sizeof(s_wk_status_buf),
             "HRM %s  GPS %s",
             s_hr_bpm > 0 ? "\xe2\x9c\x93" : "--",   // ✓ U+2713
             s_gps_fix    ? "\xe2\x9c\x93" : "--");
  }

  // Dim elapsed timer when paused — subtle state indicator
  text_layer_set_text_color(s_wk_time,
    s_state == STATE_PAUSED ? C_DIM : C_FG);

  // SELECT hint: || when active (will pause), ▶ when paused (will resume)
  text_layer_set_text(s_wk_sel_hint,
    s_state == STATE_ACTIVE ? "||" : "\xe2\x96\xb6");
  text_layer_set_text_color(s_wk_sel_hint,
    (s_state == STATE_UPLOADING || s_state == STATE_DONE) ? C_FAINT : C_DIM);
  // Status text: black for done/error result, gray otherwise
  text_layer_set_text_color(s_wk_status,
    s_state == STATE_DONE ? C_FG : C_DIM);

  text_layer_set_text(s_wk_time,     s_wk_time_buf);
  text_layer_set_text(s_wk_dist,     s_wk_dist_buf);
  text_layer_set_text(s_wk_speed,    s_wk_speed_buf);
  text_layer_set_text(s_wk_bpm,      s_wk_bpm_buf);
  text_layer_set_text(s_wk_status,   s_wk_status_buf);
}

// === Workout tick (1 s via TickTimerService) — minimal redraws for power efficiency ===
// Only the elapsed time changes every second; dist/speed/status are refreshed
// by the GPS inbox handler when new data arrives. HR refreshes on its own interval.

static void prv_tick(struct tm *tick_time, TimeUnits units_changed) {
  if (s_state != STATE_ACTIVE) return;

  // HR: read and send on its interval; redraw only if the value changed.
  s_hr_tick_count++;
  if (s_hr_tick_count >= s_hr_interval_s[s_sport]) {
    s_hr_tick_count = 0;
    int16_t prev_hr = s_hr_bpm;
    prv_read_hr();
    prv_send_hr();
    if (s_hr_bpm != prev_hr) {
      if (s_hr_bpm > 0) snprintf(s_wk_bpm_buf, sizeof(s_wk_bpm_buf), "%d bpm", s_hr_bpm);
      else              snprintf(s_wk_bpm_buf, sizeof(s_wk_bpm_buf), "-- bpm");
      text_layer_set_text(s_wk_bpm, s_wk_bpm_buf);
    }
  }

  // Elapsed time is the only field that changes every second — redraw it alone.
  fmt_time(s_wk_time_buf, sizeof(s_wk_time_buf), get_elapsed());
  text_layer_set_text(s_wk_time, s_wk_time_buf);
}

static void start_timer(void) {
  tick_timer_service_subscribe(SECOND_UNIT, prv_tick);
}

static void stop_timer(void) {
  tick_timer_service_unsubscribe();
}

// === Workout actions ===

static void action_start(void) {
  s_state          = STATE_ACTIVE;
  s_elapsed_offset = 0;
  s_seg_start      = time(NULL);
  s_distance_m     = 0;
  s_speed_cms      = 0;
  s_hr_bpm         = 0;
  s_gps_fix        = false;
  s_hr_tick_count  = 0;
  s_last_sent_hr   = -1;

  prv_read_hr();
  prv_send_cmd(CMD_START);
  start_timer();

  APP_LOG(APP_LOG_LEVEL_INFO, "Workout started: sport=%d", s_sport);
  // prv_workout_load calls update_workout_display() on push
  window_stack_push(s_workout_win, true);
}

static void action_pause(void) {
  s_elapsed_offset = get_elapsed();  // freeze before state changes
  APP_LOG(APP_LOG_LEVEL_INFO, "Paused at %lus", (unsigned long)s_elapsed_offset);
  s_state = STATE_PAUSED;
  stop_timer();
  prv_send_cmd(CMD_PAUSE);
  update_workout_display();
  vibes_short_pulse();
}

static void action_resume(void) {
  APP_LOG(APP_LOG_LEVEL_INFO, "Resumed");
  s_seg_start     = time(NULL);
  s_state         = STATE_ACTIVE;
  s_hr_tick_count = 0;
  prv_send_cmd(CMD_RESUME);
  start_timer();
  update_workout_display();
  vibes_short_pulse();
}

static void action_stop(void) {
  if (window_stack_get_top_window() == s_nav_win) window_stack_pop(false);
  s_elapsed_offset = get_elapsed();
  APP_LOG(APP_LOG_LEVEL_INFO, "Stopped: elapsed=%lus dist=%lum", (unsigned long)s_elapsed_offset, (unsigned long)s_distance_m);
  s_state = STATE_UPLOADING;
  stop_timer();
  prv_send_cmd(CMD_STOP);
  update_workout_display();
  vibes_long_pulse();
}

// === Double-press timers ===

static void prv_up_timer_cb(void *ctx) {
  s_up_armed = false;
  s_up_timer = NULL;
  if (s_state == STATE_ACTIVE || s_state == STATE_PAUSED) update_workout_display();
}

static void action_cancel(void) {
  stop_timer();
  s_state          = STATE_SELECT;
  s_elapsed_offset = 0;
  s_distance_m     = 0;
  s_speed_cms      = 0;
  s_hr_bpm         = 0;
  s_gps_fix        = false;
  prv_send_cmd(CMD_CANCEL);  // tell phone to discard accumulated GPS/HR data, no upload
  APP_LOG(APP_LOG_LEVEL_INFO, "Workout cancelled");
  vibes_short_pulse();
  s_nav_state = NAV_NONE;
  if (window_stack_contains_window(s_nav_win)) window_stack_remove(s_nav_win, false);
  window_stack_pop(true);
}

static void prv_reset_workout_state(void) {
  s_state          = STATE_SELECT;
  s_nav_state      = NAV_NONE;
  s_nav_path_n     = 0;
  s_elapsed_offset = 0;
  s_distance_m     = 0;
  s_speed_cms      = 0;
  s_hr_bpm         = 0;
  s_gps_fix        = false;
}

static void prv_upload_done_cb(void *ctx) {
  s_upload_done_timer = NULL;
  prv_reset_workout_state();
  window_stack_pop_all(true);
}

// === Click handlers — Workout window ===

static void prv_wk_select(ClickRecognizerRef r, void *ctx) {
  if (s_state == STATE_ACTIVE)       action_pause();
  else if (s_state == STATE_PAUSED)  action_resume();
  else if (s_state == STATE_DONE) {
    if (s_upload_done_timer) { app_timer_cancel(s_upload_done_timer); s_upload_done_timer = NULL; }
    prv_reset_workout_state();
    window_stack_pop(true);
  }
}

static void prv_wk_up(ClickRecognizerRef r, void *ctx) {
  if (s_state == STATE_UPLOADING || s_state == STATE_DONE) return;

  if (s_up_armed) {
    if (s_up_timer) { app_timer_cancel(s_up_timer); s_up_timer = NULL; }
    s_up_armed = false;
    action_stop();
  } else {
    s_up_armed = true;
    snprintf(s_wk_status_buf, sizeof(s_wk_status_buf), "Press UP again to stop");
    text_layer_set_text(s_wk_status, s_wk_status_buf);
    s_up_timer = app_timer_register(3000, prv_up_timer_cb, NULL);
  }
}

// Short BACK during an active/paused workout: leave the app to the watchface.
// Tracking is NOT stopped — it keeps running in the background on the phone
// (GpsService). Reopening the app later restores this screen via CMD_STATUS.
static void prv_wk_back(ClickRecognizerRef r, void *ctx) {
  if (s_state == STATE_DONE) {
    if (s_upload_done_timer) { app_timer_cancel(s_upload_done_timer); s_upload_done_timer = NULL; }
    prv_reset_workout_state();
    window_stack_pop(true);
    return;
  }
  if (s_state == STATE_UPLOADING) return;

  APP_LOG(APP_LOG_LEVEL_INFO, "Backgrounding workout (state=%d) - tracking continues", (int)s_state);
  window_stack_pop_all(true);
}

// Long-press BACK (2s hold) during an active/paused workout: discard it entirely.
static void prv_wk_back_long(ClickRecognizerRef r, void *ctx) {
  if (s_state == STATE_ACTIVE || s_state == STATE_PAUSED) action_cancel();
}

// DOWN: switch to the route screen (only when a route is being followed).
static void prv_wk_down(ClickRecognizerRef r, void *ctx) {
  if (s_nav_state == NAV_NONE || (s_state != STATE_ACTIVE && s_state != STATE_PAUSED)) return;
  window_stack_push(s_nav_win, false);
}

static void prv_wk_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_DOWN,   prv_wk_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_wk_select);
  window_single_click_subscribe(BUTTON_ID_UP,     prv_wk_up);
  window_single_click_subscribe(BUTTON_ID_BACK,   prv_wk_back);
  window_long_click_subscribe(BUTTON_ID_BACK, 2000, prv_wk_back_long, NULL);
}

// === Click handlers — Sport select window ===

static void prv_update_sport_label(void) {
  static const char *labels[] = {"CYCLING", "RUNNING", "WALKING"};
  snprintf(s_sel_sport_buf, sizeof(s_sel_sport_buf), "%s", labels[s_sport]);
  text_layer_set_text(s_sel_sport, s_sel_sport_buf);
}

static void prv_sel_up(ClickRecognizerRef r, void *ctx) {
  s_sport = (s_sport == 0) ? SPORT_WALKING : s_sport - 1;
  prv_update_sport_label();
}

static void prv_sel_down(ClickRecognizerRef r, void *ctx) {
  s_sport = (s_sport == SPORT_WALKING) ? 0 : s_sport + 1;
  prv_update_sport_label();
}

static void prv_sel_select(ClickRecognizerRef r, void *ctx) {
  action_start();
}

static void prv_sel_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_UP,     prv_sel_up);
  window_single_click_subscribe(BUTTON_ID_DOWN,   prv_sel_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_sel_select);
}

// === Sport select window ===

static void prv_update_gps_label(void) {
  if (s_worker_status == WORKER_NONE && !s_gps_fix) {
    // Companion app hasn't responded yet — guide the user
    snprintf(s_sel_gps_buf, sizeof(s_sel_gps_buf), "Open companion app");
    text_layer_set_text(s_sel_gps, s_sel_gps_buf);
    text_layer_set_text_color(s_sel_gps, C_DIM);
    return;
  }

  time_t now = time(NULL);
  HealthServiceAccessibilityMask mask =
    health_service_metric_accessible(HealthMetricHeartRateBPM, now, now);
  bool hrm_ok = (mask & HealthServiceAccessibilityMaskAvailable) &&
                health_service_peek_current_value(HealthMetricHeartRateBPM) > 0;

  if (s_worker_status == WORKER_NONE) {
    snprintf(s_sel_gps_buf, sizeof(s_sel_gps_buf), "HRM%s GPS%s",
             hrm_ok    ? "\xe2\x9c\x93" : "--",
             s_gps_fix ? "\xe2\x9c\x93" : "--");
  } else {
    const char *wkr = s_worker_status == WORKER_OK    ? "\xe2\x9c\x93" :
                      s_worker_status == WORKER_ERROR  ? "!"             : "?";
    snprintf(s_sel_gps_buf, sizeof(s_sel_gps_buf), "W%s HRM%s GPS%s",
             wkr,
             hrm_ok    ? "\xe2\x9c\x93" : "--",
             s_gps_fix ? "\xe2\x9c\x93" : "--");
  }
  text_layer_set_text(s_sel_gps, s_sel_gps_buf);
  text_layer_set_text_color(s_sel_gps, C_DIM);
}

static void prv_select_load(Window *win) {
  Layer  *root   = window_get_root_layer(win);
  GRect   bounds = layer_get_bounds(root);
  int     w      = bounds.size.w;

  s_sel_title = text_layer_create(GRect(0, 24, w, 26));
  text_layer_set_text(s_sel_title, "SELECT SPORT");
  text_layer_set_text_alignment(s_sel_title, GTextAlignmentCenter);
  text_layer_set_font(s_sel_title, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_background_color(s_sel_title, GColorClear);
  text_layer_set_text_color(s_sel_title, C_FG);
  layer_add_child(root, text_layer_get_layer(s_sel_title));

  s_sel_sport = text_layer_create(GRect(0, 88, w, 42));
  prv_update_sport_label();
  text_layer_set_text_alignment(s_sel_sport, GTextAlignmentCenter);
  text_layer_set_font(s_sel_sport, fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK));
  text_layer_set_background_color(s_sel_sport, GColorClear);
  text_layer_set_text_color(s_sel_sport, C_ACCENT);
  layer_add_child(root, text_layer_get_layer(s_sel_sport));

  // HRM + GPS status — bottom of screen, dimmed
  s_sel_gps = text_layer_create(GRect(0, 196, w, 18));
  prv_update_gps_label();
  text_layer_set_text_alignment(s_sel_gps, GTextAlignmentCenter);
  text_layer_set_font(s_sel_gps, s_icon_font_14);
  text_layer_set_background_color(s_sel_gps, GColorClear);
  layer_add_child(root, text_layer_get_layer(s_sel_gps));

  // Right-side button hints — unicode glyphs from custom font
  s_sel_up_hint = text_layer_create(GRect(w - 20, 42, 20, 24));
  text_layer_set_text(s_sel_up_hint, "\xe2\x96\xb2");   // ▲ U+25B2
  text_layer_set_text_alignment(s_sel_up_hint, GTextAlignmentCenter);
  text_layer_set_font(s_sel_up_hint, s_icon_font_14);
  text_layer_set_background_color(s_sel_up_hint, GColorClear);
  text_layer_set_text_color(s_sel_up_hint, C_DIM);
  layer_add_child(root, text_layer_get_layer(s_sel_up_hint));

  s_sel_sel_hint = text_layer_create(GRect(w - 20, 101, 20, 24));
  text_layer_set_text(s_sel_sel_hint, "\xe2\x96\xb6"); // ▶ U+25B6
  text_layer_set_text_alignment(s_sel_sel_hint, GTextAlignmentCenter);
  text_layer_set_font(s_sel_sel_hint, s_icon_font_14);
  text_layer_set_background_color(s_sel_sel_hint, GColorClear);
  text_layer_set_text_color(s_sel_sel_hint, C_DIM);
  layer_add_child(root, text_layer_get_layer(s_sel_sel_hint));

  s_sel_dn_hint = text_layer_create(GRect(w - 20, 161, 20, 24));
  text_layer_set_text(s_sel_dn_hint, "\xe2\x96\xbc");  // ▼ U+25BC
  text_layer_set_text_alignment(s_sel_dn_hint, GTextAlignmentCenter);
  text_layer_set_font(s_sel_dn_hint, s_icon_font_14);
  text_layer_set_background_color(s_sel_dn_hint, GColorClear);
  text_layer_set_text_color(s_sel_dn_hint, C_DIM);
  layer_add_child(root, text_layer_get_layer(s_sel_dn_hint));
}

static void prv_select_unload(Window *win) {
  text_layer_destroy(s_sel_title);
  text_layer_destroy(s_sel_sport);
  text_layer_destroy(s_sel_gps);
  text_layer_destroy(s_sel_up_hint);
  text_layer_destroy(s_sel_sel_hint);
  text_layer_destroy(s_sel_dn_hint);
}

// === Workout window ===

static void prv_workout_load(Window *win) {
  Layer *root   = window_get_root_layer(win);
  GRect  bounds = layer_get_bounds(root);
  int    w      = bounds.size.w;

  // Layout (200×228): time(y=14) / dist(y=74) / speed(y=114) / bpm(y=154) / status(y=194)
  // Text layers span full w so they centre on the 200px screen.
  // The ▶ hint on the right edge is a separate layer drawn on top.

  // Elapsed time — large, dims to gray on pause
  s_wk_time = text_layer_create(GRect(0, 14, w, 56));
  text_layer_set_text_alignment(s_wk_time, GTextAlignmentCenter);
  text_layer_set_font(s_wk_time, fonts_get_system_font(FONT_KEY_BITHAM_42_BOLD));
  text_layer_set_background_color(s_wk_time, GColorClear);
  text_layer_set_text_color(s_wk_time, C_FG);
  layer_add_child(root, text_layer_get_layer(s_wk_time));

  // Distance — bumped from GOTHIC_28_BOLD to the larger/heavier BITHAM_30_BLACK for legibility
  s_wk_dist = text_layer_create(GRect(0, 74, w, 36));
  text_layer_set_text_alignment(s_wk_dist, GTextAlignmentCenter);
  text_layer_set_font(s_wk_dist, fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK));
  text_layer_set_background_color(s_wk_dist, GColorClear);
  text_layer_set_text_color(s_wk_dist, C_FG);
  layer_add_child(root, text_layer_get_layer(s_wk_dist));

  // Speed / pace
  s_wk_speed = text_layer_create(GRect(0, 114, w, 36));
  text_layer_set_text_alignment(s_wk_speed, GTextAlignmentCenter);
  text_layer_set_font(s_wk_speed, fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK));
  text_layer_set_background_color(s_wk_speed, GColorClear);
  text_layer_set_text_color(s_wk_speed, C_ACCENT);
  layer_add_child(root, text_layer_get_layer(s_wk_speed));

  // Heart rate
  s_wk_bpm = text_layer_create(GRect(0, 154, w, 36));
  text_layer_set_text_alignment(s_wk_bpm, GTextAlignmentCenter);
  text_layer_set_font(s_wk_bpm, fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK));
  text_layer_set_background_color(s_wk_bpm, GColorClear);
  text_layer_set_text_color(s_wk_bpm, C_FG);
  layer_add_child(root, text_layer_get_layer(s_wk_bpm));

  // HRM ✓  GPS ✓ — small dimmed status row (same style as select screen)
  s_wk_status = text_layer_create(GRect(0, 194, w, 16));
  text_layer_set_text_alignment(s_wk_status, GTextAlignmentCenter);
  text_layer_set_font(s_wk_status, s_icon_font_14);
  text_layer_set_background_color(s_wk_status, GColorClear);
  text_layer_set_text_color(s_wk_status, C_DIM);
  layer_add_child(root, text_layer_get_layer(s_wk_status));

  // UP hint (■ stop) — top-right, aligned with UP button (~y=42), double-press to stop+upload
  s_wk_up_hint = text_layer_create(GRect(w - 20, 42, 20, 24));
  text_layer_set_text(s_wk_up_hint, "\xe2\x96\xa0");  // ■ U+25A0
  text_layer_set_text_alignment(s_wk_up_hint, GTextAlignmentCenter);
  text_layer_set_font(s_wk_up_hint, s_icon_font_14);
  text_layer_set_background_color(s_wk_up_hint, GColorClear);
  text_layer_set_text_color(s_wk_up_hint, C_FAINT);
  layer_add_child(root, text_layer_get_layer(s_wk_up_hint));

  // SELECT hint (▶/||) — right edge, aligned with SELECT button (~y=101)
  s_wk_sel_hint = text_layer_create(GRect(w - 20, 101, 20, 24));
  text_layer_set_text(s_wk_sel_hint, "\xe2\x96\xb6");  // ▶ U+25B6
  text_layer_set_text_alignment(s_wk_sel_hint, GTextAlignmentCenter);
  text_layer_set_font(s_wk_sel_hint, s_icon_font_14);
  text_layer_set_background_color(s_wk_sel_hint, GColorClear);
  text_layer_set_text_color(s_wk_sel_hint, C_DIM);
  layer_add_child(root, text_layer_get_layer(s_wk_sel_hint));

  // BACK hint (◀ cancel) — left edge, aligned with BACK button (~y=42), double-press to cancel
  s_wk_back_hint = text_layer_create(GRect(0, 42, 20, 24));
  text_layer_set_text(s_wk_back_hint, "\xe2\x97\x80");  // ◀ U+25C0
  text_layer_set_text_alignment(s_wk_back_hint, GTextAlignmentCenter);
  text_layer_set_font(s_wk_back_hint, s_icon_font_14);
  text_layer_set_background_color(s_wk_back_hint, GColorClear);
  text_layer_set_text_color(s_wk_back_hint, C_FAINT);
  layer_add_child(root, text_layer_get_layer(s_wk_back_hint));

  // DOWN hint (▼ route) — only shown while a route is followed
  s_wk_down_hint = text_layer_create(GRect(w - 20, 161, 20, 24));
  text_layer_set_text(s_wk_down_hint, "\xe2\x96\xbc");  // ▼ U+25BC
  text_layer_set_text_alignment(s_wk_down_hint, GTextAlignmentCenter);
  text_layer_set_font(s_wk_down_hint, s_icon_font_14);
  text_layer_set_background_color(s_wk_down_hint, GColorClear);
  text_layer_set_text_color(s_wk_down_hint, C_DIM);
  layer_set_hidden(text_layer_get_layer(s_wk_down_hint), s_nav_state == NAV_NONE);
  layer_add_child(root, text_layer_get_layer(s_wk_down_hint));

  update_workout_display();
}

static void prv_workout_unload(Window *win) {
  text_layer_destroy(s_wk_down_hint);
  s_wk_down_hint = NULL;
  text_layer_destroy(s_wk_time);
  text_layer_destroy(s_wk_dist);
  text_layer_destroy(s_wk_speed);
  text_layer_destroy(s_wk_bpm);
  text_layer_destroy(s_wk_status);
  text_layer_destroy(s_wk_up_hint);
  text_layer_destroy(s_wk_sel_hint);
  text_layer_destroy(s_wk_back_hint);
}


// === Navigation window (phase 3) ===

static int prv_heading_deg(void) {
  if (s_compass_deg >= 0) return s_compass_deg;
  return s_nav_course;   // -1 when unknown
}

static void prv_compass_handler(CompassHeadingData data) {
  int prev = s_compass_deg;
  if (data.compass_status >= CompassStatusCalibrating) {
    // magnetic_heading grows counter-clockwise (north is at +heading on screen, see
    // tools/compass-test), so the direction the watch top points to is 360 - heading.
    int mh = (int)TRIGANGLE_TO_DEG(data.magnetic_heading);
    s_compass_deg = (360 - mh) % 360;
  } else {
    s_compass_deg = -1;
  }
  if (s_compass_deg != prev && s_nav_map) layer_mark_dirty(s_nav_map);
}

static void prv_compass_start(void) {
  if (s_compass_on) return;
  compass_service_set_heading_filter(TRIG_MAX_ANGLE / 72);   // 5 degrees
  compass_service_subscribe(prv_compass_handler);
  s_compass_on = true;
}

static void prv_compass_stop(void) {
  if (!s_compass_on) return;
  compass_service_unsubscribe();
  s_compass_on = false;
  s_compass_deg = -1;
}

// Map: the route piece around the rider, turned so the way you face is up
// (compass, else GPS course; north-up when neither is known).
static GPoint prv_map_pt(int x, int y, GPoint me, int32_t sn, int32_t cs, int px_per_map) {
  int64_t xr = ((int64_t)x * cs - (int64_t)y * sn) / TRIG_MAX_RATIO;
  int64_t yr = ((int64_t)x * sn + (int64_t)y * cs) / TRIG_MAX_RATIO;
  int64_t sx = me.x + xr * px_per_map / NAV_MAP_M;
  int64_t sy = me.y - yr * px_per_map / NAV_MAP_M;
  if (sx < -4000) sx = -4000;
  if (sx > 4000)  sx = 4000;
  if (sy < -4000) sy = -4000;
  if (sy > 4000)  sy = 4000;
  return GPoint((int16_t)sx, (int16_t)sy);
}

static void prv_fill_poly(GContext *ctx, GPoint *pts, int n, GColor fill, GColor edge) {
  GPathInfo info = { .num_points = n, .points = pts };
  GPath *path = gpath_create(&info);
  graphics_context_set_fill_color(ctx, fill);
  gpath_draw_filled(ctx, path);
  graphics_context_set_stroke_color(ctx, edge);
  graphics_context_set_stroke_width(ctx, 1);
  gpath_draw_outline(ctx, path);
  gpath_destroy(path);
}

#define ROT(cx, cy, rad, ang) (GPoint){ (cx) + sin_lookup(ang) * (rad) / TRIG_MAX_RATIO, \
                                       (cy) - cos_lookup(ang) * (rad) / TRIG_MAX_RATIO }

static void prv_nav_map_update(Layer *layer, GContext *ctx) {
  if (s_nav_state == NAV_NONE) return;
  GRect  b  = layer_get_bounds(layer);
  GPoint me = GPoint(b.size.w / 2, b.size.h * 2 / 3);
  int heading = prv_heading_deg();
  int up      = heading >= 0 ? heading : 0;          // north-up when the direction is unknown
  int32_t ha  = DEG_TO_TRIGANGLE(up);
  int32_t sn  = sin_lookup(ha), cs = cos_lookup(ha);
  int px      = me.y - 4;

  // Route: thick lime line.
  graphics_context_set_stroke_color(ctx, C_ACCENT);
  graphics_context_set_stroke_width(ctx, 5);
  for (int i = 1; i < s_nav_path_n; i++) {
    GPoint a = prv_map_pt(s_nav_path[2 * i - 2], s_nav_path[2 * i - 1], me, sn, cs, px);
    GPoint c = prv_map_pt(s_nav_path[2 * i],     s_nav_path[2 * i + 1], me, sn, cs, px);
    graphics_draw_line(ctx, a, c);
  }
  // Route end: white ring when it is close.
  if (s_nav_path_n >= 2 && s_nav_dist_end < NAV_MAP_M * 2) {
    GPoint e = prv_map_pt(s_nav_path[2 * s_nav_path_n - 2], s_nav_path[2 * s_nav_path_n - 1], me, sn, cs, px);
    graphics_context_set_stroke_color(ctx, C_FG);
    graphics_context_set_stroke_width(ctx, 3);
    graphics_draw_circle(ctx, e, 6);
  }

  // Off route: white chevron pointing back to the route.
  if (s_nav_state == NAV_OFF_ROUTE) {
    int32_t a = DEG_TO_TRIGANGLE((((s_nav_bearing - up) % 360) + 360) % 360);
    GPoint chev[] = {
      ROT(me.x, me.y, 36, a),
      ROT(me.x, me.y, 22, a + TRIG_MAX_ANGLE / 12),
      ROT(me.x, me.y, 27, a),
      ROT(me.x, me.y, 22, a - TRIG_MAX_ANGLE / 12),
    };
    prv_fill_poly(ctx, chev, 4, C_FG, C_BG);
  }

  // Rider: white triangle pointing the way you face; a dot when the direction is unknown.
  if (heading >= 0) {
    GPoint tri[] = { GPoint(me.x, me.y - 11), GPoint(me.x + 8, me.y + 8),
                     GPoint(me.x, me.y + 4),  GPoint(me.x - 8, me.y + 8) };
    prv_fill_poly(ctx, tri, 4, C_FG, C_BG);
  } else {
    graphics_context_set_fill_color(ctx, C_BG);
    graphics_fill_circle(ctx, me, 8);
    graphics_context_set_fill_color(ctx, C_FG);
    graphics_fill_circle(ctx, me, 6);
  }

  // Small compass, top right: lime needle to north, white tail.
  GPoint  cc = GPoint(b.size.w - 22, 18);
  int32_t na = DEG_TO_TRIGANGLE((360 - up) % 360);
  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_circle(ctx, cc, 15);
  graphics_context_set_stroke_color(ctx, C_FG);
  graphics_context_set_stroke_width(ctx, 1);
  graphics_draw_circle(ctx, cc, 15);
  GPoint north[] = { ROT(cc.x, cc.y, 12, na), ROT(cc.x, cc.y, 4, na + TRIG_MAX_ANGLE / 4),
                     ROT(cc.x, cc.y, 4, na - TRIG_MAX_ANGLE / 4) };
  GPoint south[] = { ROT(cc.x, cc.y, 12, na + TRIG_MAX_ANGLE / 2), ROT(cc.x, cc.y, 4, na + TRIG_MAX_ANGLE / 4),
                     ROT(cc.x, cc.y, 4, na - TRIG_MAX_ANGLE / 4) };
  prv_fill_poly(ctx, south, 3, C_FG, C_FG);
  prv_fill_poly(ctx, north, 3, C_ACCENT, C_ACCENT);
}
#undef ROT

static void update_nav_display(void) {
  if (!s_nav_top) return;

  if (s_nav_state == NAV_OFF_ROUTE) {
    snprintf(s_nav_top_buf, sizeof(s_nav_top_buf), "OFF ROUTE");
    text_layer_set_background_color(s_nav_top, C_ACCENT);
    text_layer_set_text_color(s_nav_top, C_BG);
  } else if (s_nav_state == NAV_FINISHED) {
    snprintf(s_nav_top_buf, sizeof(s_nav_top_buf), "FINISH");
    text_layer_set_background_color(s_nav_top, C_FG);
    text_layer_set_text_color(s_nav_top, C_BG);
  } else {
    snprintf(s_nav_top_buf, sizeof(s_nav_top_buf), "%s", s_nav_name[0] ? s_nav_name : "ROUTE");
    text_layer_set_background_color(s_nav_top, C_BG);
    text_layer_set_text_color(s_nav_top, C_DIM);
  }
  text_layer_set_text(s_nav_top, s_nav_top_buf);

  char end_buf[16];
  fmt_dist(end_buf, sizeof(end_buf), (uint32_t)s_nav_dist_end);
  if (s_nav_state == NAV_OFF_ROUTE) {
    fmt_dist(s_nav_dist_buf, sizeof(s_nav_dist_buf), (uint32_t)s_nav_off_dist);
    snprintf(s_nav_info_buf, sizeof(s_nav_info_buf), "back to route");
  } else if (s_nav_state == NAV_FINISHED) {
    fmt_dist(s_nav_dist_buf, sizeof(s_nav_dist_buf), s_distance_m);
    snprintf(s_nav_info_buf, sizeof(s_nav_info_buf), "route done");
  } else if (s_nav_dist_turn >= 0) {
    fmt_dist(s_nav_dist_buf, sizeof(s_nav_dist_buf), (uint32_t)s_nav_dist_turn);
    snprintf(s_nav_info_buf, sizeof(s_nav_info_buf), "%s  \xc2\xb7  %s left",
             s_nav_turn_dir < 0 ? "turn LEFT" : "turn RIGHT", end_buf);
  } else {
    fmt_dist(s_nav_dist_buf, sizeof(s_nav_dist_buf), (uint32_t)s_nav_dist_end);
    snprintf(s_nav_info_buf, sizeof(s_nav_info_buf), "to finish");
  }
  text_layer_set_text(s_nav_dist, s_nav_dist_buf);
  text_layer_set_text(s_nav_info, s_nav_info_buf);
  text_layer_set_text_color(s_nav_dist, s_nav_state == NAV_OFF_ROUTE ? C_ACCENT : C_FG);
  layer_mark_dirty(s_nav_map);
}

static void prv_nav_apply(DictionaryIterator *iter) {
  Tuple *t = dict_find(iter, MESSAGE_KEY_NAV_STATE);
  if (!t) return;
  int prev_state = s_nav_state;
  int prev_turn  = s_nav_dist_turn;
  s_nav_state = t->value->int8;

  if ((t = dict_find(iter, MESSAGE_KEY_NAV_BEARING)))    s_nav_bearing   = t->value->int16;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_DIST_TURN)))  s_nav_dist_turn = t->value->int32;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_TURN_DIR)))   s_nav_turn_dir  = t->value->int8;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_DIST_END)))   s_nav_dist_end  = t->value->int32;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_OFF_DIST)))   s_nav_off_dist  = t->value->int32;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_COURSE)))     s_nav_course    = t->value->int16;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_PATH))) {
    int n = t->length / 4;
    if (n > NAV_PATH_MAX) n = NAV_PATH_MAX;
    memcpy(s_nav_path, t->value->data, n * 4);   // int16 little-endian pairs, same as ARM
    s_nav_path_n = n;
  }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_ROUTE_NAME)))
    snprintf(s_nav_name, sizeof(s_nav_name), "%s", t->value->cstring);

  // Alerts, once per event (only while recording).
  if (s_state == STATE_ACTIVE && prev_state != NAV_NONE) {
    if (s_nav_state == NAV_OFF_ROUTE && prev_state != NAV_OFF_ROUTE) {
      static const uint32_t seg[] = { 400, 150, 400 };
      vibes_enqueue_custom_pattern((VibePattern){ .durations = seg, .num_segments = 3 });
    } else if (s_nav_state == NAV_ON_ROUTE && prev_state == NAV_OFF_ROUTE) {
      vibes_short_pulse();
    } else if (s_nav_state == NAV_FINISHED && prev_state != NAV_FINISHED) {
      vibes_double_pulse();
    } else if (s_nav_state == NAV_ON_ROUTE && s_nav_dist_turn >= 0 &&
               s_nav_dist_turn < NAV_TURN_WARN_M && (prev_turn < 0 || prev_turn >= NAV_TURN_WARN_M)) {
      vibes_double_pulse();
    }
  }

  if (s_wk_down_hint) layer_set_hidden(text_layer_get_layer(s_wk_down_hint), s_nav_state == NAV_NONE);
  if (s_nav_state == NAV_NONE && window_stack_get_top_window() == s_nav_win) {
    window_stack_pop(false);
    return;
  }
  if (window_stack_get_top_window() == s_nav_win) update_nav_display();
}

static void prv_nav_down(ClickRecognizerRef r, void *ctx) { window_stack_pop(false); }

static void prv_nav_up(ClickRecognizerRef r, void *ctx) {
  if (s_state == STATE_UPLOADING || s_state == STATE_DONE) return;
  if (s_up_armed) {
    if (s_up_timer) { app_timer_cancel(s_up_timer); s_up_timer = NULL; }
    s_up_armed = false;
    action_stop();
  } else {
    s_up_armed = true;
    snprintf(s_nav_info_buf, sizeof(s_nav_info_buf), "Press UP again to stop");
    text_layer_set_text(s_nav_info, s_nav_info_buf);
    s_up_timer = app_timer_register(3000, prv_up_timer_cb, NULL);
  }
}

static void prv_nav_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_DOWN,   prv_nav_down);
  window_single_click_subscribe(BUTTON_ID_UP,     prv_nav_up);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_wk_select);
  window_single_click_subscribe(BUTTON_ID_BACK,   prv_wk_back);
  window_long_click_subscribe(BUTTON_ID_BACK, 2000, prv_wk_back_long, NULL);
}

static void prv_nav_load(Window *win) {
  Layer *root = window_get_root_layer(win);
  int    w    = layer_get_bounds(root).size.w;

  // 200x228: route name / map / big distance / one line of info.
  s_nav_map = layer_create(GRect(0, 22, w, 132));
  layer_set_update_proc(s_nav_map, prv_nav_map_update);
  layer_add_child(root, s_nav_map);

  s_nav_top = text_layer_create(GRect(0, 0, w, 24));
  text_layer_set_font(s_nav_top, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_text_alignment(s_nav_top, GTextAlignmentCenter);
  text_layer_set_text_color(s_nav_top, C_DIM);
  text_layer_set_background_color(s_nav_top, C_BG);
  layer_add_child(root, text_layer_get_layer(s_nav_top));

  s_nav_dist = text_layer_create(GRect(0, 152, w, 40));
  text_layer_set_font(s_nav_dist, fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK));
  text_layer_set_text_alignment(s_nav_dist, GTextAlignmentCenter);
  text_layer_set_background_color(s_nav_dist, GColorClear);
  layer_add_child(root, text_layer_get_layer(s_nav_dist));

  s_nav_info = text_layer_create(GRect(0, 194, w, 26));
  text_layer_set_font(s_nav_info, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_text_alignment(s_nav_info, GTextAlignmentCenter);
  text_layer_set_text_color(s_nav_info, C_DIM);
  text_layer_set_background_color(s_nav_info, GColorClear);
  layer_add_child(root, text_layer_get_layer(s_nav_info));

  update_nav_display();
}

static void prv_nav_appear(Window *win) { prv_compass_start(); update_nav_display(); }
static void prv_nav_disappear(Window *win) { prv_compass_stop(); }

static void prv_nav_unload(Window *win) {
  text_layer_destroy(s_nav_top);   s_nav_top = NULL;
  text_layer_destroy(s_nav_dist);  s_nav_dist = NULL;
  text_layer_destroy(s_nav_info);  s_nav_info = NULL;
  layer_destroy(s_nav_map);      s_nav_map = NULL;
}

// === Init / Deinit ===

static void prv_init(void) {
  s_icon_font_14 = fonts_load_custom_font(resource_get_handle(RESOURCE_ID_FONT_ICONS_14));
  int iv;
  iv = persist_read_int(PERSIST_KEY_HR_CYCLING);
  if (iv >= 1 && iv <= 30) s_hr_interval_s[SPORT_CYCLING] = iv;
  iv = persist_read_int(PERSIST_KEY_HR_RUNNING);
  if (iv >= 1 && iv <= 30) s_hr_interval_s[SPORT_RUNNING] = iv;
  iv = persist_read_int(PERSIST_KEY_HR_WALKING);
  if (iv >= 1 && iv <= 30) s_hr_interval_s[SPORT_WALKING] = iv;
  iv = persist_read_int(PERSIST_KEY_GPS_ACCURACY);
  if (iv == 15 || iv == 25 || iv == 50) s_gps_accuracy = iv;
  iv = persist_read_int(PERSIST_KEY_UNITS);
  if (iv == 1) s_imperial = true;

  s_select_win = window_create();
  window_set_background_color(s_select_win, C_BG);
  window_set_click_config_provider(s_select_win, prv_sel_click_config);
  window_set_window_handlers(s_select_win, (WindowHandlers){
    .load   = prv_select_load,
    .unload = prv_select_unload,
  });

  s_workout_win = window_create();
  window_set_background_color(s_workout_win, C_BG);
  window_set_click_config_provider(s_workout_win, prv_wk_click_config);
  window_set_window_handlers(s_workout_win, (WindowHandlers){
    .load   = prv_workout_load,
    .unload = prv_workout_unload,
  });

  s_nav_win = window_create();
  window_set_background_color(s_nav_win, C_BG);
  window_set_click_config_provider(s_nav_win, prv_nav_click_config);
  window_set_window_handlers(s_nav_win, (WindowHandlers){
    .load      = prv_nav_load,
    .appear    = prv_nav_appear,
    .disappear = prv_nav_disappear,
    .unload    = prv_nav_unload,
  });

  app_message_open(512, 512);
  app_message_register_inbox_received(prv_inbox_received);

  window_stack_push(s_select_win, false);

  // Ask the phone whether a workout is already in progress (e.g. left running
  // in the background). If so, prv_inbox_received() will switch to the
  // workout window with the restored state once the response arrives.
  prv_send_cmd(CMD_STATUS);
}

static void prv_deinit(void) {
  stop_timer();
  if (s_upload_done_timer) { app_timer_cancel(s_upload_done_timer); s_upload_done_timer = NULL; }
  window_destroy(s_select_win);
  window_destroy(s_workout_win);
  prv_compass_stop();
  window_destroy(s_nav_win);
  fonts_unload_custom_font(s_icon_font_14);
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
