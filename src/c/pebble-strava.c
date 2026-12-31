#include <pebble.h>
#include "look.h"
#include "look_run.h"

// === Action / sport / upload constants ===

#define CMD_START   0
#define CMD_STOP    1
#define CMD_PAUSE   2
#define CMD_RESUME  3
#define CMD_STATUS  4  // watch -> phone: "what's the current workout status?"
#define CMD_CANCEL  5  // watch -> phone: discard in-progress workout, no GPX
#define CMD_ROUTE   6  // watch -> phone: follow another route (ROUTE_PICK) during a ride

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
#define PERSIST_KEY_SCREENS       9
#define PERSIST_KEY_PAGE          10  // last ride screen shown
#define PERSIST_KEY_RIDE          11  // 0 = none, else 1 + sport (ride running on the phone)
#define PERSIST_KEY_RIDE_PAUSED   12
#define PERSIST_KEY_RIDE_ELAPSED  13  // seconds, at PERSIST_KEY_RIDE_SAVED_AT
#define PERSIST_KEY_RIDE_SAVED_AT 14
#define PERSIST_KEY_MAP_ZOOM      15  // index in MAP_ZOOM_M
#define PERSIST_KEY_THEME         16  // 4 bytes from the phone: accent r, g, b, number font family
#define PERSIST_KEY_LOOK          17  // 1 = light when you look at the watch during a ride (off by default)

// Ride screens: pages of boxes, see "Ride screens" below.
#define MAX_PAGES 10
#define CELLS     5
enum { F_NONE, F_SPEED, F_AVG, F_PACE, F_DIST, F_TIME, F_CLOCK, F_HR, F_TO_END, F_NEXT_TURN, F_COMPASS, F_MAP, F_NODE, F_STOP,
       F_LAST_KM, F_AVG_PACE, F_ZONE, F_COACH, F_NODE_DIST, F_COUNT };
enum { L_ONE = 1, L_TWO_ROWS, L_BIG_TWO, L_TWO_BIG, L_GRID, L_THREE_ROWS, L_FOUR_ROWS, L_CENTER_FOUR, L_COUNT };
typedef struct { uint8_t layout; uint8_t f[CELLS]; } Page;
static Page s_pages[MAX_PAGES] = {
  { L_GRID,       { F_SPEED, F_DIST, F_TIME, F_HR } },
  { L_THREE_ROWS, { F_AVG, F_CLOCK, F_PACE, F_NONE } },
  { L_BIG_TWO,    { F_MAP, F_NEXT_TURN, F_TO_END, F_NONE } },
};
static int  s_page_n = 3;
static int  s_page   = 0;
static bool s_light  = false;
// Ride on junctions (set in the app): with a junction route, keep the next junction in front
// and do not buzz before every turn.
static bool s_nodes  = false;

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
// Dark (default) or light, set from the phone app. Lime stays lime as a fill (C_LIME,
// black text on it); as text or line the accent is lime on black and black on white.
static GColor s_col_bg, s_col_fg, s_col_dim, s_col_faint, s_col_accent, s_col_alarm;
static GColor s_col_lime = { .argb = GColorSpringBudARGB8 };
#define C_BG      s_col_bg
#define C_FG      s_col_fg
#define C_ACCENT  s_col_accent
#define C_DIM     s_col_dim         // secondary text and button hints
#define C_FAINT   s_col_faint       // disabled, lines between boxes
#define C_LIME    s_col_lime        // the accent chosen on the site, #AAFF00 (Good Vibes lime) by default
#define C_ALARM   s_col_alarm       // red: something does not work (heart rate, GPS, upload)

#define NAV_TURN_WARN_M 60
// Map zoom: metres from the rider to the top of the map. Long SELECT on a map screen
// steps through them; the phone sends the route up to 1500 m ahead.
static const int MAP_ZOOM_M[] = { 125, 250, 500, 1000 };
#define MAP_ZOOMS 4
static int s_map_zoom = 1;   // 250 m
#define NAV_MAP_M       (MAP_ZOOM_M[s_map_zoom])
#define NAV_PATH_MAX    60   // points in the route piece sent by the phone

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
static bool     s_phone_seen   = false;  // the phone app answered since this app started
static bool     s_status_known = false;  // CMD_STATUS answered, or no longer needed (new ride)
static int      s_status_tries = 0;
#define STATUS_RETRY_MS  3000
#define STATUS_RETRY_MAX 20
static int8_t   s_worker_status = WORKER_NONE;  // hide W until worker explicitly confirmed

static bool      s_up_armed   = false;
static bool      s_cancel_armed = false;   // BACK held once: hold again to discard the ride
static AppTimer *s_cancel_timer = NULL;
static void prv_cancel_disarm(void);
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

// Navigation window (phase 3)

static int  s_nav_state     = NAV_NONE;
static int  s_nav_bearing   = 0;     // absolute direction to steer to, degrees from north
static int  s_nav_dist_turn = -1;    // metres to the next turn, -1 = none ahead
static int  s_nav_turn_dir  = 0;     // -1 left, +1 right; 2 = a target without a route
#define NAV_IS_TARGET (s_nav_turn_dir == 2)
static int  s_nav_dist_end  = 0;
static int  s_nav_off_dist  = 0;
static int  s_nav_course    = -1;    // GPS course from the phone, -1 = unknown (standing still)
static int  s_compass_deg   = -1;    // heading the watch top points to, -1 = no usable compass
static bool s_compass_on    = false;
static bool s_compass_tune  = false; // the compass still has to be calibrated: heading may be far off
static time_t s_nav_course_at = 0;   // when the GPS course came in
#define NAV_COURSE_MAX_S 6           // the phone sends it about every 2 s
static char s_nav_name[25]  = "";

// Saved routes from the phone (message ROUTES), for the route menu before a ride.
#define ROUTES_MAX 10
// kind: 'T' target, 'N' over a junction network, 'R' other route, 0 = sent by an older phone app.
typedef struct {
  char id[16]; char name[48]; int16_t km10;   // km10 -1 = target
  char kind; bool loop; uint8_t junctions; uint8_t stops; int16_t ascent; char refs[64];
  char shape[65];   // outline for the little map: '0'+x, '0'+y pairs (0..63, north up)
} RouteItem;
static RouteItem s_routes[ROUTES_MAX];
static int   s_route_n      = 0;
static bool  s_routes_known = false;   // false until the phone sent its list
static char  s_route_active[16] = "";  // id of the route the phone follows, "" = none
static bool  s_route_picked = false;   // send ROUTE_PICK with the next CMD_START
static Window    *s_route_win;
static MenuLayer *s_route_menu;
// Screen sets from the phone ("Fietsen", "Lopen" ...): names and which one is in use.
#define SETS_MAX 8
static char s_set_names[SETS_MAX][21];
static int  s_set_n = 0, s_set_active = 0;
static Window    *s_opt_win;     // main screen during a ride, DOWN: route, screen set, light on look
static MenuLayer *s_opt_menu;
static Window    *s_rdet_win;     // one route: its info, START at SELECT, UP/DOWN the other routes
static Layer     *s_rdet_layer;
static int        s_rdet_idx;
static TextLayer *s_sel_route;
static char s_sel_route_buf[56];
static int16_t s_nav_path[NAV_PATH_MAX * 2];   // x east, y north, metres from the rider
static int  s_nav_path_n    = 0;
// Next junction (knooppunt) on a route over a node network, from the phone (NAV_NODE...).
static bool s_node_known    = false;   // the phone sent junction info for this route
static char s_node_ref[9]   = "";      // junction to ride to, "" = all passed
static char s_node_next[9]  = "";      // the one after it
static int  s_node_dist     = 0;
static int  s_node_bearing  = 0;
// Next stop chosen in the planner (café, coffee, food or an own stop), from the phone (NAV_STOP...).
#define STOP_NEAR    1   // NAV_STOP_ALERT values, see StopTracker.kt
#define STOP_ARRIVED 2
#define STOP_PAUSED  3
#define STOP_RESUMED 4
static bool s_stop_known    = false;   // the phone sent stop info for this route
static char s_stop_name[96] = "";      // stop to ride to, "" = all passed
static int  s_stop_dist     = 0;
static int  s_stop_bearing  = 0;
// Banner over the ride screen: what happened at a stop, with its name, for a few seconds.
static Layer    *s_banner_layer;
static AppTimer *s_banner_timer = NULL;
static int  s_banner_alert = 0;        // 0 = no banner
static char s_banner_name[96] = "";
#define BANNER_SPLIT 9                 // s_banner_alert for a km (or mile) split
static char s_banner_title[24] = "";
// Junction reached: a screen-filling card for 10 s with the junction you are at and, big,
// the next one with its arrow and distance. DOWN or BACK closes it.
static AppTimer *s_node_pop_timer = NULL;
static char s_node_reached[9] = "";

// Running aids (2026-12-16): splits per km (per mile in imperial units), heart-rate zone and a
// target pace, the last two sent by the phone after the screens (SCREENS extras).
static uint8_t  s_max_hr      = 190;   // for the zones, as on the site: Z1 = 50-60 % ... Z5 = 90 %+
static uint16_t s_target_pace = 0;     // seconds per km (mile), 0 = no target
static bool     s_splits      = true;  // buzz and show the time at every km
static int      s_split_n     = -1;    // splits done; -1 = not known yet (app reopened mid-ride)
static uint32_t s_split_el    = 0;     // elapsed time at the last split
static uint32_t s_last_split  = 0;     // seconds the last km took, 0 = none yet

// Persistent display buffers (TextLayer holds pointer, not a copy)
static char s_sel_sport_buf[16];
static char s_sel_gps_buf[24];
static char s_wk_status_buf[40];

// === Formatting ===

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
static void stop_timer(void);
static void prv_upload_done_cb(void *ctx);
static void start_timer(void);
static void prv_next_page(void);
static void prv_screens_apply(DictionaryIterator *iter);
static void prv_nav_apply(DictionaryIterator *iter);
static void prv_stop_apply(DictionaryIterator *iter);
static void prv_routes_apply(const char *text);
static void prv_theme_apply(const uint8_t *b);
static void prv_update_route_label(void);
static void prv_route_km(char *buf, size_t n, const RouteItem *r);
static void prv_draw_node_sign(GContext *ctx, GPoint c, int r, const char *ref);
static GFont prv_num_font(int i);
static void prv_sel_busy_refresh(void);
static void prv_check_split(void);
static void prv_health_start(uint32_t since);
static bool prv_draw_alerts(GContext *ctx, GRect area, bool center);
static Layer *s_sel_alert;   // sport screen: red icons when something does not work
static void prv_sel_busy_update(Layer *layer, GContext *ctx);
static Layer *s_sel_busy;   // main screen during a ride: covers the sport choice
static void prv_toggle_light(void);
static bool prv_riding(void);
static bool prv_can_switch_route(void);
static bool prv_page_has(int p, int f1, int f2);
static void prv_compass_start(void);
static void prv_compass_stop(void);
static void prv_node_pop_close(void);
static Layer *s_node_pop;

// === AppMessage ===

static void prv_inbox_received(DictionaryIterator *iter, void *ctx) {
  Tuple *t;
  bool gps_updated = false;

  // Any of these comes from the phone app itself: the "open companion app" hint can go.
  if (dict_find(iter, MESSAGE_KEY_STATUS_STATE)) s_status_known = true;
  if (!s_phone_seen && (s_status_known || dict_find(iter, MESSAGE_KEY_GPS_HAS_FIX) || dict_find(iter, MESSAGE_KEY_WORKER_STATUS))) {
    s_phone_seen = true;
    if (window_stack_get_top_window() == s_select_win && s_sel_gps) prv_update_gps_label();
  }

  t = dict_find(iter, MESSAGE_KEY_GPS_DISTANCE);
  if (t) {
    uint32_t d = (uint32_t)t->value->int32;
    if (d != s_distance_m) { s_distance_m = d; gps_updated = true; prv_check_split(); }
  }

  t = dict_find(iter, MESSAGE_KEY_HEALTH_SINCE);
  if (t) prv_health_start((uint32_t)t->value->int32);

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
    else if (top == s_select_win) { if (s_sel_gps) prv_update_gps_label(); prv_sel_busy_refresh(); }
  }

  prv_nav_apply(iter);
  prv_stop_apply(iter);
  prv_screens_apply(iter);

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
      if (s_state == STATE_ACTIVE) start_timer(); else stop_timer();
    } else if (state == STATUS_NONE && (s_state == STATE_ACTIVE || s_state == STATE_PAUSED)) {
      // The phone has no ride (e.g. it ended while the app was closed): back to the start.
      stop_timer();
      prv_reset_workout_state();
      persist_write_int(PERSIST_KEY_RIDE, 0);
      if (window_stack_get_top_window() == s_workout_win) window_stack_pop(false);
      prv_sel_busy_refresh();
    }
  }

  // Credential storage: JS sends creds after config save; watch persists them.
  // On fresh install, JS sends CRED_REQUEST and watch sends them back.
  t = dict_find(iter, MESSAGE_KEY_ROUTES);
  if (t && t->type == TUPLE_CSTRING) prv_routes_apply(t->value->cstring);

  // The look chosen on the site: accent colour and number font (r, g, b, family).
  t = dict_find(iter, MESSAGE_KEY_THEME);
  if (t && t->type == TUPLE_BYTE_ARRAY && t->length >= 4) prv_theme_apply(t->value->data);

  // "<active>\t<name>\t<name>...": the screen sets for the DOWN menu on the main screen.
  t = dict_find(iter, MESSAGE_KEY_SCREEN_SETS);
  if (t && t->type == TUPLE_CSTRING) {
    const char *v = t->value->cstring;
    s_set_active = atoi(v);
    s_set_n = 0;
    const char *p = strchr(v, '\t');
    while (p && s_set_n < SETS_MAX) {
      p++;
      const char *e = strchr(p, '\t');
      int n = e ? (int)(e - p) : (int)strlen(p);
      if (n > 20) n = 20;
      memcpy(s_set_names[s_set_n], p, n); s_set_names[s_set_n][n] = 0;
      s_set_n++;
      p = e;
    }
    if (s_set_active < 0 || s_set_active >= s_set_n) s_set_active = 0;
    if (s_opt_menu) menu_layer_reload_data(s_opt_menu);
    prv_sel_busy_refresh();
  }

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
      if (s_sel_alert) layer_set_hidden(s_sel_alert, true);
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

static int s_pending_cmd = -1;   // a command that found the outbox busy (health history going out)

static void prv_send_cmd(int action) {
  DictionaryIterator *iter;
  // A new ride: a late "no ride" answer to an earlier question must not be asked for again.
  if (action == CMD_START) s_status_known = true;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) { s_pending_cmd = action; return; }
  dict_write_int8(iter, MESSAGE_KEY_CMD_ACTION, (int8_t)action);
  if (action == CMD_START) {
    dict_write_int8(iter, MESSAGE_KEY_CMD_SPORT,            (int8_t)s_sport);
    dict_write_int8(iter, MESSAGE_KEY_SETTINGS_GPS_ACCURACY,(int8_t)s_gps_accuracy);
    dict_write_int8(iter, MESSAGE_KEY_SETTINGS_UNITS,       s_imperial ? 1 : 0);
    if (s_route_picked) dict_write_cstring(iter, MESSAGE_KEY_ROUTE_PICK, s_route_active);
  } else if (action == CMD_ROUTE) {
    dict_write_cstring(iter, MESSAGE_KEY_ROUTE_PICK, s_route_active);
  }
  app_message_outbox_send();
}

/** The phone may still be waking up when the watch app starts: ask again until it answers. */
static void prv_status_retry(void *ctx) {
  if (s_status_known || s_status_tries++ >= STATUS_RETRY_MAX) return;
  if (s_pending_cmd < 0) prv_send_cmd(CMD_STATUS);
  app_timer_register(STATUS_RETRY_MS, prv_status_retry, NULL);
}

static void prv_send_hr(void) {
  if (s_hr_bpm <= 0 || s_hr_bpm == s_last_sent_hr) return;
  s_last_sent_hr = s_hr_bpm;
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return;
  dict_write_int16(iter, MESSAGE_KEY_HR_BPM, s_hr_bpm);
  app_message_outbox_send();
}

// === Health history: Pebble Health -> phone -> site ===
// When the phone answers the app's start with HEALTH_SINCE (the last minute it has, 0 = none),
// the watch sends everything newer it still keeps: minutes (steps, heart rate, movement, light),
// day totals for the last 30 days and the sleep, walks and runs it noticed. One message at a
// time, the next when the phone took the previous one. Only on the start screen: a ride starts
// at once and the rest waits for the next time.

#define HS_LOOKBACK  (7 * 24 * 3600)
#define HS_CHUNK     60     // minutes per message
#define HS_DAYS      30
#define HS_DAYS_MSG  10
#define HS_SESS_MAX  40
static int      s_hs_phase = 0;     // 0 = idle, 1 = minutes, 2 = days, 3 = sessions, 4 = done, 5 = done sent
static time_t   s_hs_next  = 0;     // next minute to read
static time_t   s_hs_sent_from = 0; // first minute of the message in the outbox
static int      s_hs_day   = 0;     // next day back (0 = today)
static int      s_hs_day_from = 0;  // first day of the message in the outbox
static int      s_hs_retry = 0;
static HealthMinuteData s_hs_min[HS_CHUNK];
static uint8_t  s_hs_buf[8 + HS_CHUNK * 6];
static int      s_hs_sn = 0;

static void put32(uint8_t *p, uint32_t v) { p[0] = v; p[1] = v >> 8; p[2] = v >> 16; p[3] = v >> 24; }

static bool prv_health_send(uint32_t key, const uint8_t *data, int len) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return false;
  if (len >= 0) dict_write_data(iter, key, data, len);
  else dict_write_int8(iter, key, 1);
  return app_message_outbox_send() == APP_MSG_OK;
}

static bool prv_hs_sess_cb(HealthActivity a, time_t start, time_t end, void *ctx) {
  if (s_hs_sn >= HS_SESS_MAX) return false;
  int kind = a == HealthActivitySleep ? 1 : a == HealthActivityRestfulSleep ? 2 : a == HealthActivityWalk ? 3 :
             a == HealthActivityRun ? 4 : a == HealthActivityOpenWorkout ? 5 : 0;
  if (!kind || end <= start) return true;
  uint8_t *p = s_hs_buf + 1 + s_hs_sn * 9;
  p[0] = kind; put32(p + 1, (uint32_t)start); put32(p + 5, (uint32_t)(end - start));
  s_hs_sn++;
  return true;
}

static void prv_health_step(void *ctx);

// Builds and sends the next message. Returns false only when the outbox refused it.
static bool prv_health_next(void) {
  time_t now = time(NULL);
  if (s_hs_phase == 1) {
    time_t limit = now - now % 60;   // the current minute is not complete yet
    for (int guard = 0; guard < 200 && s_hs_next < limit; guard++) {
      time_t st = s_hs_next, en = st + HS_CHUNK * 60;
      if (en > limit) en = limit;
      uint32_t n = health_service_get_minute_history(s_hs_min, HS_CHUNK, &st, &en);
      if (n == 0 || en <= s_hs_next) { s_hs_next += HS_CHUNK * 60; continue; }
      s_hs_sent_from = s_hs_next;
      s_hs_next = en;
      // [start, n, (steps, hr, vmc lo, vmc hi, light, flags) x n]; flags bit 0 = invalid
      put32(s_hs_buf, (uint32_t)st); s_hs_buf[4] = (uint8_t)n;
      bool any = false;
      for (uint32_t i = 0; i < n; i++) {
        uint8_t *p = s_hs_buf + 5 + i * 6;
        HealthMinuteData *m = &s_hs_min[i];
        p[0] = m->steps; p[1] = m->heart_rate_bpm; p[2] = m->vmc & 0xff; p[3] = m->vmc >> 8;
        p[4] = m->light; p[5] = m->is_invalid ? 1 : 0;
        if (!m->is_invalid) any = true;
      }
      if (!any) continue;
      return prv_health_send(MESSAGE_KEY_HEALTH_MIN, s_hs_buf, 5 + n * 6);
    }
    if (s_hs_next < limit) { app_timer_register(30, prv_health_step, NULL); return true; }  // many empty hours: go on shortly
    s_hs_phase = 2; s_hs_day = 0;
  }
  if (s_hs_phase == 2) {
    // [n, (yyyymmdd, steps, active s, distance m, sleep s, deep sleep s, active kcal, resting kcal) x n]
    while (s_hs_day < HS_DAYS) {
      int n = 0;
      s_hs_day_from = s_hs_day;
      for (; s_hs_day < HS_DAYS && n < HS_DAYS_MSG; s_hs_day++) {
        time_t start = time_start_of_today() - s_hs_day * 24 * 3600;
        time_t end = s_hs_day == 0 ? now : start + 24 * 3600;
        if (!(health_service_metric_accessible(HealthMetricStepCount, start, end) & HealthServiceAccessibilityMaskAvailable)) continue;
        struct tm *lt = localtime(&start);
        uint8_t *p = s_hs_buf + 1 + n * 32;
        put32(p, (uint32_t)((lt->tm_year + 1900) * 10000 + (lt->tm_mon + 1) * 100 + lt->tm_mday));
        const HealthMetric ms[7] = { HealthMetricStepCount, HealthMetricActiveSeconds, HealthMetricWalkedDistanceMeters,
          HealthMetricSleepSeconds, HealthMetricSleepRestfulSeconds, HealthMetricActiveKCalories, HealthMetricRestingKCalories };
        for (int k = 0; k < 7; k++) put32(p + 4 + k * 4, (uint32_t)health_service_sum(ms[k], start, end));
        n++;
      }
      if (n) { s_hs_buf[0] = n; return prv_health_send(MESSAGE_KEY_HEALTH_DAYS, s_hs_buf, 1 + n * 32); }
    }
    s_hs_phase = 3;
  }
  if (s_hs_phase == 3) {
    // [n, (kind, start, duration) x n]; kind 1 sleep, 2 deep sleep, 3 walk, 4 run, 5 workout
    s_hs_sn = 0;
    health_service_activities_iterate(HealthActivityMaskAll, now - HS_LOOKBACK, now, HealthIterationDirectionPast, prv_hs_sess_cb, NULL);
    s_hs_phase = 4;
    if (s_hs_sn) { s_hs_buf[0] = s_hs_sn; if (!prv_health_send(MESSAGE_KEY_HEALTH_SESS, s_hs_buf, 1 + s_hs_sn * 9)) { s_hs_phase = 3; return false; } return true; }
  }
  if (s_hs_phase == 4) {
    if (!prv_health_send(MESSAGE_KEY_HEALTH_DONE, NULL, -1)) return false;
    s_hs_phase = 5;
    return true;
  }
  return true;
}

static void prv_health_step(void *ctx) {
  if (!s_hs_phase || s_hs_phase == 5) return;
  if (s_state != STATE_SELECT) { s_hs_phase = 0; return; }   // a ride started: next time
  if (!prv_health_next()) {
    // The outbox was busy: a few tries, then wait for the next time the app opens.
    if (s_hs_phase == 1) s_hs_next = s_hs_sent_from;
    else if (s_hs_phase == 2) s_hs_day = s_hs_day_from;
    if (++s_hs_retry > 5) { s_hs_phase = 0; return; }
    app_timer_register(800, prv_health_step, NULL);
  }
}

static void prv_health_start(uint32_t since) {
  if (s_hs_phase || s_state != STATE_SELECT) return;
  time_t now = time(NULL);
  time_t from = now - HS_LOOKBACK;
  if (since && (time_t)since + 60 > from) from = (time_t)since + 60;
  s_hs_next = from - from % 60;
  s_hs_phase = 1; s_hs_retry = 0;
  app_timer_register(300, prv_health_step, NULL);
}

static void prv_outbox_sent(DictionaryIterator *iter, void *ctx) {
  if (s_pending_cmd >= 0) { int a = s_pending_cmd; s_pending_cmd = -1; prv_send_cmd(a); }
  if (!s_hs_phase) return;
  s_hs_retry = 0;
  if (s_hs_phase == 5) { s_hs_phase = 0; return; }
  app_timer_register(s_pending_cmd >= 0 ? 300 : 30, prv_health_step, NULL);
}

static void prv_outbox_failed(DictionaryIterator *iter, AppMessageResult reason, void *ctx) {
  if (s_pending_cmd >= 0) { int a = s_pending_cmd; s_pending_cmd = -1; prv_send_cmd(a); }
  if (!s_hs_phase) return;
  // Not taken by the phone: the same message once more.
  if (++s_hs_retry > 5) { s_hs_phase = 0; return; }
  if (s_hs_phase == 1) s_hs_next = s_hs_sent_from;
  else if (s_hs_phase == 2) s_hs_day = s_hs_day_from;
  else if (s_hs_phase == 4) s_hs_phase = 3;
  else if (s_hs_phase == 5) s_hs_phase = 4;
  app_timer_register(1000, prv_health_step, NULL);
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

// === Workout tick (1 s) ===

static void prv_tick(struct tm *tick_time, TimeUnits units_changed) {
  if (s_state != STATE_ACTIVE) return;
  s_hr_tick_count++;
  if (s_hr_tick_count >= s_hr_interval_s[s_sport]) {
    s_hr_tick_count = 0;
    prv_read_hr();
    prv_send_hr();
  }
  update_workout_display();
}

// === Light when you look at the watch, only while recording ===
// look.h knows a calm arm (walking, standing); look_run.h averages the steps out for running.
// The system keeps deciding on the light itself: ambient sensor, timeout, backlight switched off.

static bool s_look_light = false;
static bool s_look_on    = false;   // subscribed to the accelerometer

static void prv_look_handler(AccelData *d, uint32_t n) {
  bool look = false;
  for (uint32_t i = 0; i < n; i++) {
    if (d[i].did_vibrate) continue;
    if (s_sport == SPORT_RUNNING) look |= look_run_feed(d[i].x, d[i].y, d[i].z);
    else look |= look_feed(d[i].x, d[i].y, d[i].z) == LOOK_STARTED;
  }
  if (!look) return;
  APP_LOG(APP_LOG_LEVEL_INFO, "Look: light");
  light_enable_interaction();
}

static void prv_look_update(bool recording) {
  bool on = recording && s_look_light;
  if (on == s_look_on) return;
  s_look_on = on;
  if (!on) { accel_data_service_unsubscribe(); return; }
  look_run_reset();
  accel_data_service_subscribe(2, prv_look_handler);
  accel_service_set_sampling_rate(ACCEL_SAMPLING_10HZ);
}

static void start_timer(void) {
  tick_timer_service_subscribe(SECOND_UNIT, prv_tick);
  prv_look_update(true);
}

static void stop_timer(void) {
  tick_timer_service_unsubscribe();
  prv_look_update(false);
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
  s_split_n        = 0;
  s_split_el       = 0;
  s_last_split     = 0;
  s_hr_tick_count  = 0;
  s_last_sent_hr   = -1;

  prv_read_hr();
  prv_send_cmd(CMD_START);
  persist_write_int(PERSIST_KEY_RIDE, 1 + s_sport);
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
  s_elapsed_offset = get_elapsed();
  APP_LOG(APP_LOG_LEVEL_INFO, "Stopped: elapsed=%lus dist=%lum", (unsigned long)s_elapsed_offset, (unsigned long)s_distance_m);
  s_state = STATE_UPLOADING;
  persist_write_int(PERSIST_KEY_RIDE, 0);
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
  prv_send_cmd(CMD_CANCEL);
  persist_write_int(PERSIST_KEY_RIDE, 0);  // tell phone to discard accumulated GPS/HR data, no upload
  APP_LOG(APP_LOG_LEVEL_INFO, "Workout cancelled");
  static const uint32_t gone[] = { 900 };   // one very long buzz: the ride is gone
  vibes_enqueue_custom_pattern((VibePattern){ .durations = gone, .num_segments = 1 });
  s_nav_state = NAV_NONE;
  window_stack_pop(true);
}

static void prv_reset_workout_state(void) {
  persist_write_int(PERSIST_KEY_RIDE, 0);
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
    update_workout_display();
    s_up_timer = app_timer_register(3000, prv_up_timer_cb, NULL);
  }
}

// Short BACK during an active/paused workout: back to the main screen, which shows the
// running ride (ACTIVE) with open, stop and light/dark. Tracking is NOT stopped. BACK
// there leaves the app to the watchface; the ride keeps running on the phone (GpsService)
// and reopening the app restores the ride screen via CMD_STATUS.
static void prv_wk_back(ClickRecognizerRef r, void *ctx) {
  if (s_state == STATE_DONE) {
    if (s_upload_done_timer) { app_timer_cancel(s_upload_done_timer); s_upload_done_timer = NULL; }
    prv_reset_workout_state();
    window_stack_pop(true);
    return;
  }
  if (s_state == STATE_UPLOADING) return;
  if (s_node_pop && !layer_get_hidden(s_node_pop)) { prv_node_pop_close(); return; }
  // Asked "discard?": a short BACK keeps the ride.
  if (s_cancel_armed) { prv_cancel_disarm(); update_workout_display(); return; }

  APP_LOG(APP_LOG_LEVEL_INFO, "Main screen during workout (state=%d) - tracking continues", (int)s_state);
  if (s_up_armed) {
    if (s_up_timer) { app_timer_cancel(s_up_timer); s_up_timer = NULL; }
    s_up_armed = false;
  }
  window_stack_pop(true);
}

static void prv_cancel_timer_cb(void *ctx) {
  s_cancel_armed = false;
  s_cancel_timer = NULL;
  if (s_state == STATE_ACTIVE || s_state == STATE_PAUSED) update_workout_display();
}

static void prv_cancel_disarm(void) {
  if (s_cancel_timer) { app_timer_cancel(s_cancel_timer); s_cancel_timer = NULL; }
  s_cancel_armed = false;
}

// Long-press BACK (2s hold): first hold asks, a second hold within 5 s discards the ride.
// A slip of the thumb (gloves) no longer throws a ride away.
static void prv_wk_back_long(ClickRecognizerRef r, void *ctx) {
  if (s_state != STATE_ACTIVE && s_state != STATE_PAUSED) return;
  if (s_cancel_armed) {
    prv_cancel_disarm();
    action_cancel();
    return;
  }
  s_cancel_armed = true;
  vibes_long_pulse();
  update_workout_display();
  s_cancel_timer = app_timer_register(5000, prv_cancel_timer_cb, NULL);
}

// DOWN: next page of the ride screens.
static void prv_wk_down(ClickRecognizerRef r, void *ctx) {
  if (s_state != STATE_ACTIVE && s_state != STATE_PAUSED) return;
  if (s_node_pop && !layer_get_hidden(s_node_pop)) { prv_node_pop_close(); return; }
  prv_next_page();
}

static void prv_long_down(ClickRecognizerRef r, void *ctx) { prv_toggle_light(); }

// Long SELECT on a screen with the map: next zoom step (125, 250, 500, 1000 m, then back).
// Elsewhere it does what a short press does, so a long press never gets lost.
static void prv_wk_select_long(ClickRecognizerRef r, void *ctx) {
  if ((s_state == STATE_ACTIVE || s_state == STATE_PAUSED) && prv_page_has(s_page, F_MAP, F_MAP)) {
    s_map_zoom = (s_map_zoom + 1) % MAP_ZOOMS;
    persist_write_int(PERSIST_KEY_MAP_ZOOM, s_map_zoom + 1);
    vibes_short_pulse();
    update_workout_display();
    return;
  }
  prv_wk_select(r, ctx);
}

static void prv_wk_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_DOWN,   prv_wk_down);
  window_long_click_subscribe(BUTTON_ID_DOWN, 700, prv_long_down, NULL);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_wk_select);
  window_long_click_subscribe(BUTTON_ID_SELECT, 600, prv_wk_select_long, NULL);
  window_single_click_subscribe(BUTTON_ID_UP,     prv_wk_up);
  window_single_click_subscribe(BUTTON_ID_BACK,   prv_wk_back);
  window_long_click_subscribe(BUTTON_ID_BACK, 2000, prv_wk_back_long, NULL);
}

// === Route menu ===
// SELECT on the sport screen opens this list when the phone has saved routes:
// "No route" first, then the routes (the one followed last is preselected).

/** Copies at most n bytes of src (up to a tab or newline) without cutting a UTF-8 character. */
static const char *prv_copy_field(char *dst, size_t size, const char *src) {
  size_t i = 0;
  while (src[i] && src[i] != '\t' && src[i] != '\n') i++;
  size_t n = i < size - 1 ? i : size - 1;
  while (n > 0 && n < i && ((uint8_t)src[n] & 0xC0) == 0x80) n--;  // back to a character start
  memcpy(dst, src, n);
  dst[n] = 0;
  return src + i;
}

static void prv_routes_apply(const char *text) {
  const char *p = prv_copy_field(s_route_active, sizeof(s_route_active), text);
  if (*p == '\n') p++;
  s_route_n = 0;
  while (*p && s_route_n < ROUTES_MAX) {
    RouteItem *r = &s_routes[s_route_n];
    char num[8];
    p = prv_copy_field(r->id, sizeof(r->id), p);   if (*p != '\t') break; p++;
    p = prv_copy_field(num, sizeof(num), p);       if (*p != '\t') break; p++;
    p = prv_copy_field(r->name, sizeof(r->name), p);
    r->km10 = (int16_t)atoi(num);
    // Since 2.13.0-beta.7 the phone adds: kind, junctions, stops, ascent, junction numbers.
    r->kind = 0; r->loop = false; r->junctions = 0; r->stops = 0; r->ascent = 0; r->refs[0] = 0; r->shape[0] = 0;
    if (*p == '\t') {
      char f[8];
      p = prv_copy_field(f, sizeof(f), p + 1);
      r->kind = f[0]; r->loop = f[0] && f[1] == 'L';
      if (*p == '\t') { p = prv_copy_field(f, sizeof(f), p + 1); r->junctions = (uint8_t)atoi(f); }
      if (*p == '\t') { p = prv_copy_field(f, sizeof(f), p + 1); r->stops = (uint8_t)atoi(f); }
      if (*p == '\t') { p = prv_copy_field(f, sizeof(f), p + 1); r->ascent = (int16_t)atoi(f); }
      if (*p == '\t') p = prv_copy_field(r->refs, sizeof(r->refs), p + 1);
      // Since 2.13.0-beta.10: the shape of a route without junctions.
      if (*p == '\t') p = prv_copy_field(r->shape, sizeof(r->shape), p + 1);
    }
    if (r->id[0]) s_route_n++;
    while (*p && *p != '\n') p++;
    if (*p == '\n') p++;
  }
  s_routes_known = true;
  prv_update_route_label();
  if (s_route_menu) menu_layer_reload_data(s_route_menu);
  if (s_rdet_layer) {
    if (s_rdet_idx >= s_route_n) s_rdet_idx = s_route_n - 1;
    if (s_rdet_idx < 0) window_stack_remove(s_rdet_win, false);
    else layer_mark_dirty(s_rdet_layer);
  }
}

static int prv_route_index(const char *id) {
  for (int i = 0; i < s_route_n; i++) if (strcmp(s_routes[i].id, id) == 0) return i;
  return -1;
}

static uint16_t prv_route_rows(MenuLayer *m, uint16_t section, void *ctx) { return s_route_n + 1; }

static int16_t prv_route_header_h(MenuLayer *m, uint16_t section, void *ctx) { return 28; }

static void prv_route_header(GContext *ctx, const Layer *cell, uint16_t section, void *data) {
  GRect b = layer_get_bounds(cell);
  graphics_context_set_text_color(ctx, C_DIM);
  graphics_draw_text(ctx, prv_riding() ? "SWITCH ROUTE" : "ROUTES", fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(0, 2, b.size.w, 24), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
}

static int16_t prv_route_row_h(MenuLayer *m, MenuIndex *idx, void *ctx) { return 52; }

static void prv_route_row(GContext *ctx, const Layer *cell, MenuIndex *idx, void *data) {
  static char sub[40];
  if (idx->row == 0) {
    menu_cell_basic_draw(ctx, cell, "No route", prv_riding() ? "Keep recording" : "Record only", NULL);
    return;
  }
  RouteItem *r = &s_routes[idx->row - 1];
  char d[12];
  if (r->km10 < 0) snprintf(sub, sizeof(sub), "Target - compass");
  else {
    prv_route_km(d, sizeof(d), r);
    if (prv_riding() && strcmp(r->id, s_route_active) == 0) snprintf(sub, sizeof(sub), "%s \xc2\xb7 now", d);
    else if (r->junctions) snprintf(sub, sizeof(sub), "%s \xc2\xb7 %d junctions", d, r->junctions);
    else if (r->loop) snprintf(sub, sizeof(sub), "%s \xc2\xb7 loop", d);
    else snprintf(sub, sizeof(sub), "%s", d);
  }
  menu_cell_basic_draw(ctx, cell, r->name, sub, NULL);
}

/** "42.3 km" or "26.3 mi". */
static void prv_route_km(char *buf, size_t n, const RouteItem *r) {
  if (s_imperial) {
    int mi10 = (r->km10 * 1000 + 804) / 1609;
    snprintf(buf, n, "%d.%d mi", mi10 / 10, mi10 % 10);
  } else snprintf(buf, n, "%d.%d km", r->km10 / 10, r->km10 % 10);
}

/** Follows route i (-1 = none): starts the ride, or during a ride switches to it. */
static void prv_route_choose(int i) {
  bool same = prv_riding() && i >= 0 && strcmp(s_routes[i].id, s_route_active) == 0;
  if (i < 0) s_route_active[0] = 0;
  else snprintf(s_route_active, sizeof(s_route_active), "%s", s_routes[i].id);
  s_route_picked = true;
  prv_update_route_label();
  if (s_rdet_layer) window_stack_remove(s_rdet_win, false);
  window_stack_remove(s_route_win, false);
  if (same) { window_stack_push(s_workout_win, true); return; }   // already following it
  if (prv_riding()) {
    // During a ride: only the route changes, the recording goes on. The old guidance goes
    // away at once; the phone sends the new route with the next GPS fix.
    prv_send_cmd(CMD_ROUTE);
    s_nav_state = NAV_NONE;
    s_nav_path_n = 0;
    s_nav_name[0] = 0;
    s_node_known = false; s_node_ref[0] = 0; s_node_next[0] = 0;
    s_stop_known = false; s_stop_name[0] = 0;
    vibes_short_pulse();
    window_stack_push(s_workout_win, true);
    return;
  }
  action_start();
}

// SELECT on a route: its info first (START there); "No route" starts at once.
// A long SELECT on a route starts it without the info.
static void prv_route_pick(MenuLayer *m, MenuIndex *idx, void *ctx) {
  if (idx->row == 0) { prv_route_choose(-1); return; }
  s_rdet_idx = idx->row - 1;
  window_stack_push(s_rdet_win, true);
}

static void prv_route_pick_long(MenuLayer *m, MenuIndex *idx, void *ctx) {
  prv_route_choose((int)idx->row - 1);
}

// === One route ===

/** The route's outline in r, north up: a lime line, a dot at the start, a ring at the end. */
static void prv_draw_shape(GContext *ctx, GRect r, const char *shape, bool loop) {
  int n = (int)strlen(shape) / 2;
  if (n < 2) return;
  int side = r.size.w < r.size.h ? r.size.w : r.size.h;
  int ox = r.origin.x + (r.size.w - side) / 2, oy = r.origin.y + (r.size.h - side) / 2;
  #define SHAPE_PT(i) GPoint(ox + (shape[2 * (i)] - '0') * side / 63, oy + (shape[2 * (i) + 1] - '0') * side / 63)
  for (int pass = s_light ? 0 : 1; pass < 2; pass++) {
    graphics_context_set_stroke_color(ctx, pass ? C_LIME : GColorBlack);
    graphics_context_set_stroke_width(ctx, pass ? 3 : 7);
    for (int i = 1; i < n; i++) graphics_draw_line(ctx, SHAPE_PT(i - 1), SHAPE_PT(i));
  }
  if (!loop) {
    graphics_context_set_stroke_color(ctx, C_FG);
    graphics_context_set_stroke_width(ctx, 2);
    graphics_draw_circle(ctx, SHAPE_PT(n - 1), 5);
  }
  graphics_context_set_fill_color(ctx, C_FG);
  graphics_fill_circle(ctx, SHAPE_PT(0), 5);
  graphics_context_set_stroke_color(ctx, C_BG);
  graphics_context_set_stroke_width(ctx, 1);
  graphics_draw_circle(ctx, SHAPE_PT(0), 5);
  #undef SHAPE_PT
}

static void prv_rdet_update(Layer *layer, GContext *ctx) {
  if (s_rdet_idx < 0 || s_rdet_idx >= s_route_n) return;
  RouteItem *r = &s_routes[s_rdet_idx];
  GRect b = layer_get_bounds(layer);
  int w = b.size.w;
  GFont f18 = fonts_get_system_font(FONT_KEY_GOTHIC_18);
  GFont f18b = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont f24b = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  char buf[40];
  bool now = prv_riding() && strcmp(r->id, s_route_active) == 0;

  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  // Band: what kind of route, and which of how many.
  const char *kind = r->km10 < 0 ? "TARGET" : r->kind == 'N' ? (r->loop ? "JUNCTION LOOP" : "JUNCTIONS")
                   : r->loop ? "LOOP" : "ROUTE";
  graphics_context_set_fill_color(ctx, C_FG);
  graphics_fill_rect(ctx, GRect(0, 0, w, 24), 0, GCornerNone);
  graphics_context_set_text_color(ctx, C_BG);
  graphics_draw_text(ctx, kind, f18b, GRect(8, 0, w - 60, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  snprintf(buf, sizeof(buf), "%d/%d", s_rdet_idx + 1, s_route_n);
  graphics_draw_text(ctx, buf, f18b, GRect(w - 60, 0, 52, 22), GTextOverflowModeFill, GTextAlignmentRight, NULL);

  // Name, up to two lines.
  graphics_context_set_text_color(ctx, C_FG);
  graphics_draw_text(ctx, r->name, f24b, GRect(6, 24, w - 28, 56), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  // Distance, and START (or FOLLOW, NOW) next to the SELECT button.
  if (r->km10 >= 0) {
    char num[12], *unit;
    prv_route_km(num, sizeof(num), r);
    unit = strchr(num, ' ');
    if (unit) *unit++ = 0;
    GFont nf = prv_num_font(3);
    GSize sz = graphics_text_layout_get_content_size(num, nf, GRect(0, 0, 120, 40), GTextOverflowModeFill, GTextAlignmentLeft);
    graphics_draw_text(ctx, num, nf, GRect(6, 82, 120, 40), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    if (unit) graphics_draw_text(ctx, unit, f18, GRect(10 + sz.w, 94, 40, 22), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  } else {
    graphics_draw_text(ctx, "Compass", f24b, GRect(6, 84, 110, 30), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  }
  const char *act = now ? "NOW" : prv_riding() ? "FOLLOW" : "START";
  // The route already followed: an outline (nothing to do), the others a lime button.
  if (now) {
    graphics_context_set_stroke_color(ctx, C_FG);
    graphics_context_set_stroke_width(ctx, 2);
    graphics_draw_round_rect(ctx, GRect(w - 83, 91, 90, 30), 6);
    graphics_context_set_text_color(ctx, C_FG);
  } else {
    graphics_context_set_fill_color(ctx, C_LIME);
    graphics_fill_rect(ctx, GRect(w - 84, 90, 84, 32), 6, GCornersLeft);
    graphics_context_set_text_color(ctx, GColorBlack);
  }
  graphics_draw_text(ctx, act, f18b, GRect(w - 80, 94, 56, 22), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, "\xe2\x96\xb6", s_icon_font_14, GRect(w - 20, 97, 20, 20), GTextOverflowModeFill, GTextAlignmentCenter, NULL);

  // Climb and stops.
  buf[0] = 0;
  if (r->ascent > 0) {
    if (s_imperial) snprintf(buf, sizeof(buf), "+%d ft", (int)(r->ascent * 328 / 100));
    else snprintf(buf, sizeof(buf), "+%d m", r->ascent);
  }
  if (r->stops) snprintf(buf + strlen(buf), sizeof(buf) - strlen(buf), "%s%d stop%s", buf[0] ? " \xc2\xb7 " : "", r->stops, r->stops == 1 ? "" : "s");
  if (r->kind == 0 && r->km10 >= 0) snprintf(buf, sizeof(buf), "Update the phone app for more");
  graphics_context_set_text_color(ctx, C_DIM);
  graphics_draw_text(ctx, buf, f18, GRect(6, 124, w - 28, 22), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  // The junctions in order, as signs: two rows of five, the last one "+n" when there are more.
  if (r->refs[0]) {
    const int rad = 16, step = 35, x0 = 6 + rad;
    int n = 0;
    const char *p = r->refs;
    while (*p && n < 10) {
      while (*p == ' ') p++;
      if (!*p) break;
      char ref[8]; int k = 0;
      while (*p && *p != ' ' && k < (int)sizeof(ref) - 1) ref[k++] = *p++;
      while (*p && *p != ' ') p++;
      ref[k] = 0;
      if (strcmp(ref, "...") == 0) break;
      int left = r->junctions - n;
      GPoint c = GPoint(x0 + (n % 5) * step, 166 + (n / 5) * 38);
      if (n == 9 && left > 1) {
        snprintf(ref, sizeof(ref), "+%d", left);
        graphics_context_set_text_color(ctx, C_FG);
        graphics_draw_text(ctx, ref, f18b, GRect(c.x - rad, c.y - 12, 2 * rad + 4, 22), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
      } else prv_draw_node_sign(ctx, c, rad, ref);
      n++;
    }
  } else if (r->shape[0]) {
    prv_draw_shape(ctx, GRect(10, 150, w - 40, 72), r->shape, r->loop);
  } else if (r->km10 < 0) {
    graphics_draw_text(ctx, "An arrow points the way, no route to follow.", f18, GRect(6, 150, w - 28, 50), GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL);
  }

  // UP and DOWN: the other routes.
  if (s_route_n > 1) {
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "\xe2\x96\xb2", s_icon_font_14, GRect(w - 20, 36, 20, 20), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    graphics_draw_text(ctx, "\xe2\x96\xbc", s_icon_font_14, GRect(w - 20, 196, 20, 20), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  }
}

static void prv_rdet_move(int d) {
  if (s_route_n < 2) return;
  s_rdet_idx = (s_rdet_idx + d + s_route_n) % s_route_n;
  if (s_route_menu) menu_layer_set_selected_index(s_route_menu, MenuIndex(0, s_rdet_idx + 1), MenuRowAlignCenter, false);
  layer_mark_dirty(s_rdet_layer);
}
static void prv_rdet_up(ClickRecognizerRef rec, void *ctx)   { prv_rdet_move(-1); }
static void prv_rdet_down(ClickRecognizerRef rec, void *ctx) { prv_rdet_move(1); }
static void prv_rdet_select(ClickRecognizerRef rec, void *ctx) { prv_route_choose(s_rdet_idx); }

static void prv_rdet_click_config(void *ctx) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 300, prv_rdet_up);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 300, prv_rdet_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_rdet_select);
}

static void prv_rdet_load(Window *win) {
  Layer *root = window_get_root_layer(win);
  s_rdet_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_rdet_layer, prv_rdet_update);
  layer_add_child(root, s_rdet_layer);
}

static void prv_rdet_unload(Window *win) {
  layer_destroy(s_rdet_layer);
  s_rdet_layer = NULL;
}

static void prv_route_load(Window *win) {
  Layer *root = window_get_root_layer(win);
  s_route_menu = menu_layer_create(layer_get_bounds(root));
  menu_layer_set_callbacks(s_route_menu, NULL, (MenuLayerCallbacks){
    .get_num_rows      = prv_route_rows,
    .get_header_height = prv_route_header_h,
    .draw_header       = prv_route_header,
    .get_cell_height   = prv_route_row_h,
    .draw_row          = prv_route_row,
    .select_click      = prv_route_pick,
    .select_long_click = prv_route_pick_long,
  });
  menu_layer_set_normal_colors(s_route_menu, C_BG, C_FG);
  menu_layer_set_highlight_colors(s_route_menu, C_LIME, GColorBlack);
  menu_layer_set_click_config_onto_window(s_route_menu, win);
  int i = prv_route_index(s_route_active);
  menu_layer_set_selected_index(s_route_menu, MenuIndex(0, i + 1), MenuRowAlignCenter, false);
  layer_add_child(root, menu_layer_get_layer(s_route_menu));
}

static void prv_route_unload(Window *win) {
  menu_layer_destroy(s_route_menu);
  s_route_menu = NULL;
}

// === Options during a ride: another route, another set of screens, light on look ===

static bool prv_opt_has_route(void) { return prv_can_switch_route(); }
static int prv_opt_sets(void) { return s_set_n > 1 ? s_set_n : 0; }
static uint16_t prv_opt_rows(MenuLayer *m, uint16_t section, void *ctx) { return (prv_opt_has_route() ? 1 : 0) + prv_opt_sets() + 1; }
static int16_t prv_opt_header_h(MenuLayer *m, uint16_t section, void *ctx) { return 28; }
static void prv_opt_header(GContext *ctx, const Layer *cell, uint16_t section, void *data) {
  GRect b = layer_get_bounds(cell);
  graphics_context_set_text_color(ctx, C_DIM);
  graphics_draw_text(ctx, "OPTIONS", fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD), GRect(0, 2, b.size.w, 24),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}
static int16_t prv_opt_row_h(MenuLayer *m, MenuIndex *idx, void *ctx) { return 48; }
static void prv_opt_row(GContext *ctx, const Layer *cell, MenuIndex *idx, void *data) {
  int i = idx->row;
  if (prv_opt_has_route()) {
    if (i == 0) {
      int r = prv_route_index(s_route_active);
      menu_cell_basic_draw(ctx, cell, "Other route", r >= 0 ? s_routes[r].name : "No route", NULL);
      return;
    }
    i--;
  }
  if (i >= prv_opt_sets()) {
    menu_cell_basic_draw(ctx, cell, "Light on look", s_look_light ? "On" : "Off", NULL);
    return;
  }
  menu_cell_basic_draw(ctx, cell, s_set_names[i], i == s_set_active ? "In use" : NULL, NULL);
}
static void prv_opt_pick(MenuLayer *m, MenuIndex *idx, void *ctx) {
  int i = idx->row;
  if (prv_opt_has_route()) {
    if (i == 0) { window_stack_remove(s_opt_win, false); window_stack_push(s_route_win, true); return; }
    i--;
  }
  if (i >= prv_opt_sets()) {
    s_look_light = !s_look_light;
    persist_write_int(PERSIST_KEY_LOOK, s_look_light ? 1 : 0);
    prv_look_update(s_state == STATE_ACTIVE);
    menu_layer_reload_data(m);
    return;
  }
  if (i != s_set_active) {
    // The phone sends that set's screens back; they replace the pages as soon as they arrive.
    DictionaryIterator *iter;
    if (app_message_outbox_begin(&iter) == APP_MSG_OK) {
      dict_write_int8(iter, MESSAGE_KEY_SET_PICK, (int8_t)i);
      app_message_outbox_send();
      s_set_active = i;
    }
    vibes_short_pulse();
  }
  window_stack_remove(s_opt_win, false);
  window_stack_push(s_workout_win, true);
}
static void prv_opt_load(Window *win) {
  Layer *root = window_get_root_layer(win);
  s_opt_menu = menu_layer_create(layer_get_bounds(root));
  menu_layer_set_callbacks(s_opt_menu, NULL, (MenuLayerCallbacks){
    .get_num_rows      = prv_opt_rows,
    .get_header_height = prv_opt_header_h,
    .draw_header       = prv_opt_header,
    .get_cell_height   = prv_opt_row_h,
    .draw_row          = prv_opt_row,
    .select_click      = prv_opt_pick,
  });
  menu_layer_set_normal_colors(s_opt_menu, C_BG, C_FG);
  menu_layer_set_highlight_colors(s_opt_menu, C_LIME, GColorBlack);
  menu_layer_set_click_config_onto_window(s_opt_menu, win);
  menu_layer_set_selected_index(s_opt_menu, MenuIndex(0, prv_opt_sets() ? s_set_active + (prv_opt_has_route() ? 1 : 0) : 0), MenuRowAlignCenter, false);
  layer_add_child(root, menu_layer_get_layer(s_opt_menu));
}
static void prv_opt_unload(Window *win) {
  menu_layer_destroy(s_opt_menu);
  s_opt_menu = NULL;
}

/** Route line on the sport screen: what the next ride will follow. */
static void prv_update_route_label(void) {
  if (!s_sel_route) return;
  if (!s_routes_known || s_route_n == 0) {
    text_layer_set_text(s_sel_route, "");
    return;
  }
  int i = prv_route_index(s_route_active);
  snprintf(s_sel_route_buf, sizeof(s_sel_route_buf), "%s", i >= 0 ? s_routes[i].name : "No route");
  text_layer_set_text(s_sel_route, s_sel_route_buf);
}

// === Click handlers — Sport select window ===

static void prv_update_sport_label(void) {
  static const char *labels[] = {"CYCLING", "RUNNING", "WALKING"};
  snprintf(s_sel_sport_buf, sizeof(s_sel_sport_buf), "%s", labels[s_sport]);
  text_layer_set_text(s_sel_sport, s_sel_sport_buf);
}

static bool prv_riding(void) { return s_state == STATE_ACTIVE || s_state == STATE_PAUSED; }

static void prv_sel_up(ClickRecognizerRef r, void *ctx) {
  if (prv_riding()) {
    // Stop from the main screen: ask first, as on the ride screen (UP twice).
    if (s_up_armed) {
      if (s_up_timer) { app_timer_cancel(s_up_timer); s_up_timer = NULL; }
      s_up_armed = false;
      action_stop();
      window_stack_push(s_workout_win, true);   // shows saving / saved, as after a stop there
    } else {
      s_up_armed = true;
      vibes_short_pulse();
      update_workout_display();
      s_up_timer = app_timer_register(3000, prv_up_timer_cb, NULL);
    }
    return;
  }
  if (s_state != STATE_SELECT) return;
  s_sport = (s_sport == 0) ? SPORT_WALKING : s_sport - 1;
  prv_update_sport_label();
}

static bool prv_can_switch_route(void) { return prv_riding() && s_routes_known && s_route_n > 0; }

static void prv_sel_down(ClickRecognizerRef r, void *ctx) {
  if (prv_riding()) {
    // During a ride: options (recording goes on); light/dark stays on long DOWN.
    if (s_up_armed) return;
    window_stack_push(s_opt_win, true);
    return;
  }
  if (s_state != STATE_SELECT) return;
  s_sport = (s_sport == SPORT_WALKING) ? 0 : s_sport + 1;
  prv_update_sport_label();
}

static void prv_sel_select(ClickRecognizerRef r, void *ctx) {
  if (prv_riding() || s_state == STATE_UPLOADING || s_state == STATE_DONE) {
    window_stack_push(s_workout_win, true);   // back into the running ride
    return;
  }
  // Saved routes: choose one first. Without a list (phone not answered yet) the phone
  // keeps the route set in the app.
  if (s_routes_known && s_route_n > 0) window_stack_push(s_route_win, true);
  else { s_route_picked = false; action_start(); }
}

static void prv_sel_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_UP,     prv_sel_up);
  window_single_click_subscribe(BUTTON_ID_DOWN,   prv_sel_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_sel_select);
  window_long_click_subscribe(BUTTON_ID_DOWN, 700, prv_long_down, NULL);
}

// === Sport select window ===

static void prv_sel_alert_update(Layer *layer, GContext *ctx) {
  prv_draw_alerts(ctx, layer_get_bounds(layer), true);
}

/** Bottom of the sport screen: a hint while the phone has not answered, else red icons
 *  for what does not work, and nothing when all works. */
static void prv_update_gps_label(void) {
  bool no_phone = !s_phone_seen;
  // Companion app hasn't responded yet — guide the user
  text_layer_set_text(s_sel_gps, no_phone ? "Open companion app" : "");
  text_layer_set_text_color(s_sel_gps, C_DIM);
  if (s_sel_alert) { layer_set_hidden(s_sel_alert, no_phone); layer_mark_dirty(s_sel_alert); }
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

  // Route the next ride follows (only when the phone has saved routes)
  s_sel_route = text_layer_create(GRect(4, 134, w - 28, 24));
  text_layer_set_text_alignment(s_sel_route, GTextAlignmentCenter);
  text_layer_set_font(s_sel_route, fonts_get_system_font(FONT_KEY_GOTHIC_18));
  text_layer_set_overflow_mode(s_sel_route, GTextOverflowModeTrailingEllipsis);
  text_layer_set_background_color(s_sel_route, GColorClear);
  text_layer_set_text_color(s_sel_route, C_DIM);
  layer_add_child(root, text_layer_get_layer(s_sel_route));
  prv_update_route_label();

  // HRM + GPS status — bottom of screen, dimmed
  s_sel_alert = layer_create(GRect(0, 194, w, 26));
  layer_set_update_proc(s_sel_alert, prv_sel_alert_update);
  layer_add_child(root, s_sel_alert);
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

  // During a ride: the main screen shows it (ACTIVE), on top of the sport choice.
  s_sel_busy = layer_create(bounds);
  layer_set_update_proc(s_sel_busy, prv_sel_busy_update);
  layer_add_child(root, s_sel_busy);
  prv_sel_busy_refresh();
}

// Back from the ride screen: the band shows the ride (it may have been restored after load).
static void prv_select_appear(Window *win) { prv_sel_busy_refresh(); }

static void prv_select_unload(Window *win) {
  text_layer_destroy(s_sel_title);
  text_layer_destroy(s_sel_sport);
  text_layer_destroy(s_sel_route);
  s_sel_route = NULL;
  text_layer_destroy(s_sel_gps);
  layer_destroy(s_sel_alert);
  s_sel_alert = NULL;
  text_layer_destroy(s_sel_up_hint);
  text_layer_destroy(s_sel_sel_hint);
  text_layer_destroy(s_sel_dn_hint);
  layer_destroy(s_sel_busy);
  s_sel_busy = NULL;
}

// === Ride screens ===
// One window with pages. Each page has a layout (where the boxes are) and a field per
// box (what it shows). Set up in the phone app; defaults below. DOWN goes to the next page.

static Layer *s_cells_root;              // holds the boxes of the current page
static Layer *s_cell_layers[CELLS];
static Layer *s_status_layer;            // bottom line: GPS/HRM, pause, messages, page dots
static int    s_cell_count = 0;

// Every number on the watch in one face, Roboto Bold, largest first: the system's 49 and the
// same font from resources (digits, ':', '.', '-') at smaller sizes. The decimals of a value
// use the same face two sizes smaller, so 24.3 reads as one number (DESIGN.md).
#define NUM_FONTS 6
static GFont s_num_fonts[NUM_FONTS];
// Families for the numbers (THEME from the phone): Roboto, Roboto Slab, Roboto Mono, Oswald.
// Roboto's largest size is the system font, so its slot 0 is not a resource.
#define NUM_FAMILIES 4
static const uint32_t NUM_FONT_RES[NUM_FAMILIES][NUM_FONTS] = {
  { 0, RESOURCE_ID_FONT_ROBOTO_NUM_42, RESOURCE_ID_FONT_ROBOTO_NUM_36, RESOURCE_ID_FONT_ROBOTO_NUM_30,
    RESOURCE_ID_FONT_ROBOTO_NUM_25, RESOURCE_ID_FONT_ROBOTO_NUM_20 },
  { RESOURCE_ID_FONT_SLAB_NUM_49, RESOURCE_ID_FONT_SLAB_NUM_42, RESOURCE_ID_FONT_SLAB_NUM_36, RESOURCE_ID_FONT_SLAB_NUM_30,
    RESOURCE_ID_FONT_SLAB_NUM_25, RESOURCE_ID_FONT_SLAB_NUM_20 },
  { RESOURCE_ID_FONT_MONO_NUM_49, RESOURCE_ID_FONT_MONO_NUM_42, RESOURCE_ID_FONT_MONO_NUM_36, RESOURCE_ID_FONT_MONO_NUM_30,
    RESOURCE_ID_FONT_MONO_NUM_25, RESOURCE_ID_FONT_MONO_NUM_20 },
  { RESOURCE_ID_FONT_OSWALD_NUM_49, RESOURCE_ID_FONT_OSWALD_NUM_42, RESOURCE_ID_FONT_OSWALD_NUM_36, RESOURCE_ID_FONT_OSWALD_NUM_30,
    RESOURCE_ID_FONT_OSWALD_NUM_25, RESOURCE_ID_FONT_OSWALD_NUM_20 },
};
static int s_num_family = 0;

static void prv_num_fonts_load(void) {
  for (int i = 0; i < NUM_FONTS; i++)
    s_num_fonts[i] = NUM_FONT_RES[s_num_family][i] ? fonts_load_custom_font(resource_get_handle(NUM_FONT_RES[s_num_family][i]))
                                                    : fonts_get_system_font(FONT_KEY_ROBOTO_BOLD_SUBSET_49);
}

static void prv_num_fonts_unload(void) {
  for (int i = 0; i < NUM_FONTS; i++) if (NUM_FONT_RES[s_num_family][i]) fonts_unload_custom_font(s_num_fonts[i]);
}
static const int NUM_FONT_PX[NUM_FONTS] = { 49, 42, 36, 30, 25, 20 };
static GFont prv_num_font(int i) { return s_num_fonts[i]; }

static bool prv_field_needs_route(int f) { return f == F_TO_END || f == F_NEXT_TURN || f == F_MAP || f == F_NODE || f == F_NODE_DIST || f == F_STOP; }

static bool prv_page_has(int p, int f1, int f2) {
  for (int i = 0; i < CELLS; i++) if (s_pages[p].f[i] == f1 || s_pages[p].f[i] == f2) return true;
  return false;
}

// Every page is shown; boxes that need a route show the "no route" icon without one.
static bool prv_page_visible(int p) { return true; }

static int prv_visible_count(void) {
  int n = 0;
  for (int p = 0; p < s_page_n; p++) if (prv_page_visible(p)) n++;
  return n;
}

/** Box rectangles for a layout, inside the 200 x 206 area above the status line. */
static int prv_layout_cells(int layout, GRect *r) {
  switch (layout) {
    case L_ONE:
      r[0] = GRect(0, 0, 200, 206); return 1;
    case L_TWO_ROWS:
      r[0] = GRect(0, 0, 200, 103); r[1] = GRect(0, 103, 200, 103); return 2;
    case L_BIG_TWO:
      r[0] = GRect(0, 0, 200, 124); r[1] = GRect(0, 124, 100, 82); r[2] = GRect(100, 124, 100, 82); return 3;
    case L_TWO_BIG:
      r[0] = GRect(0, 0, 100, 82); r[1] = GRect(100, 0, 100, 82); r[2] = GRect(0, 82, 200, 124); return 3;
    case L_THREE_ROWS:
      r[0] = GRect(0, 0, 200, 69); r[1] = GRect(0, 69, 200, 69); r[2] = GRect(0, 138, 200, 68); return 3;
    case L_FOUR_ROWS:
      r[0] = GRect(0, 0, 200, 52); r[1] = GRect(0, 52, 200, 51); r[2] = GRect(0, 103, 200, 52); r[3] = GRect(0, 155, 200, 51); return 4;
    case L_CENTER_FOUR:
      // One big box in the middle, two small ones above it and two below.
      r[0] = GRect(0, 52, 200, 102);
      r[1] = GRect(0, 0, 100, 52);   r[2] = GRect(100, 0, 100, 52);
      r[3] = GRect(0, 154, 100, 52); r[4] = GRect(100, 154, 100, 52); return 5;
    case L_GRID:
    default:
      r[0] = GRect(0, 0, 100, 103); r[1] = GRect(100, 0, 100, 103);
      r[2] = GRect(0, 103, 100, 103); r[3] = GRect(100, 103, 100, 103); return 4;
  }
}

// --- numbers without units (the unit goes next to the label) ---

static const char *prv_num_dist(char *buf, size_t n, uint32_t m) {
  if (!s_imperial) {
    if (m < 1000) { snprintf(buf, n, "%lu", (unsigned long)m); return "m"; }
    if (m < 10000) snprintf(buf, n, "%lu.%02lu", (unsigned long)(m / 1000), (unsigned long)((m % 1000) / 10));
    else           snprintf(buf, n, "%lu.%lu", (unsigned long)(m / 1000), (unsigned long)((m % 1000) / 100));
    return "km";
  }
  if (m < 1609) { snprintf(buf, n, "%lu", (unsigned long)m * 5000 / 1524); return "ft"; }
  snprintf(buf, n, "%lu.%02lu", (unsigned long)(m / 1609), (unsigned long)((m % 1609) * 100 / 1609));
  return "mi";
}

static const char *prv_num_speed(char *buf, size_t n, uint32_t cms) {
  uint32_t div = s_imperial ? 1609 : 1000;
  uint32_t v10 = cms * 360 / div;                      // tenths of km/h (or mph)
  snprintf(buf, n, "%lu.%lu", (unsigned long)(v10 / 10), (unsigned long)(v10 % 10));
  return s_imperial ? "mph" : "km/h";
}

static const char *prv_num_pace(char *buf, size_t n, uint32_t cms) {
  if (cms < 30) { snprintf(buf, n, "--:--"); }
  else {
    unsigned long s = (s_imperial ? 160934UL : 100000UL) / cms;
    if (s > 5999) s = 5999;
    snprintf(buf, n, "%lu:%02lu", s / 60, s % 60);
  }
  return s_imperial ? "/mi" : "/km";
}

typedef struct {
  char        val[16];
  const char *label;
  const char *unit;
  bool        alarm;       // lime box with black text (off route)
} CellText;

static void prv_field_text(int f, CellText *c) {
  c->val[0] = 0; c->label = ""; c->unit = ""; c->alarm = false;
  size_t n = sizeof(c->val);
  uint32_t el = get_elapsed();
  switch (f) {
    case F_SPEED: c->label = "SPEED"; c->unit = prv_num_speed(c->val, n, s_speed_cms); break;
    case F_AVG:   c->label = "AVG";   c->unit = prv_num_speed(c->val, n, el ? s_distance_m * 100 / el : 0); break;
    case F_PACE:  c->label = "PACE";  c->unit = prv_num_pace(c->val, n, s_speed_cms); break;
    case F_DIST:  c->label = "DIST";  c->unit = prv_num_dist(c->val, n, s_distance_m); break;
    case F_TIME: {
      c->label = "TIME";
      unsigned long h = el / 3600, m = (el % 3600) / 60, s = el % 60;
      if (h) snprintf(c->val, n, "%lu:%02lu:%02lu", h, m, s); else snprintf(c->val, n, "%02lu:%02lu", m, s);
      break;
    }
    case F_CLOCK: {
      c->label = "CLOCK";
      time_t now = time(NULL);
      strftime(c->val, n, clock_is_24h_style() ? "%H:%M" : "%I:%M", localtime(&now));
      break;
    }
    case F_LAST_KM: {
      // The time of the last full km: steadier than the pace of the moment.
      c->label = s_imperial ? "LAST MI" : "LAST KM";
      if (s_last_split) snprintf(c->val, n, "%lu:%02lu", (unsigned long)(s_last_split / 60), (unsigned long)(s_last_split % 60));
      else snprintf(c->val, n, "--:--");
      break;
    }
    case F_AVG_PACE:
      c->label = "AVG"; c->unit = prv_num_pace(c->val, n, el ? s_distance_m * 100 / el : 0); break;
    case F_ZONE: {
      c->label = "ZONE";
      static char zunit[12];
      if (s_hr_bpm > 0) {
        int pct = s_hr_bpm * 100 / (s_max_hr ? s_max_hr : 190);
        int z = pct < 50 ? 0 : pct >= 90 ? 5 : (pct - 50) / 10 + 1;
        snprintf(c->val, n, "%d", z);
        snprintf(zunit, sizeof(zunit), "%d bpm", s_hr_bpm);
        c->unit = zunit;
      } else snprintf(c->val, n, "--");
      break;
    }
    case F_COACH: {
      // Ahead of or behind the target pace, in time: + is behind, - is ahead.
      uint32_t unit_m = s_imperial ? 1609 : 1000;
      if (!s_target_pace) { c->label = "COACH"; c->unit = "no pace"; snprintf(c->val, n, "--"); break; }
      if (s_distance_m < 100) { c->label = "COACH"; snprintf(c->val, n, "%u:%02u", s_target_pace / 60, s_target_pace % 60); c->unit = s_imperial ? "/mi" : "/km"; break; }
      int32_t want = (int32_t)((uint64_t)s_distance_m * s_target_pace / unit_m);
      int32_t diff = (int32_t)el - want;
      uint32_t a = diff < 0 ? -diff : diff;
      c->label = diff > 0 ? "BEHIND" : "AHEAD";
      if (a >= 60) snprintf(c->val, n, "%lu:%02lu", (unsigned long)(a / 60), (unsigned long)(a % 60));
      else snprintf(c->val, n, "%lu", (unsigned long)a);
      c->unit = a >= 60 ? "" : "s";
      break;
    }
    case F_HR:
      c->label = "HR"; c->unit = "bpm";
      if (s_hr_bpm > 0) snprintf(c->val, n, "%d", s_hr_bpm); else snprintf(c->val, n, "--");
      break;
    case F_NODE_DIST: {
      // Distance to the next junction as a plain number; the label names the junction.
      static char nlabel[16];
      if (s_node_known && s_node_ref[0]) {
        snprintf(nlabel, sizeof(nlabel), "TO %s", s_node_ref);
        c->label = nlabel;
        c->unit = prv_num_dist(c->val, n, (uint32_t)s_node_dist);
      } else { c->label = "TO NODE"; snprintf(c->val, n, "--"); }
      break;
    }
    case F_TO_END:
      c->label = NAV_IS_TARGET ? "TO TARGET" : "TO END";
      c->unit = prv_num_dist(c->val, n, (uint32_t)s_nav_dist_end);
      break;
    case F_NEXT_TURN:
      if (s_nav_state == NAV_NONE) {
        c->label = "NEXT TURN";
      } else if (s_nav_state == NAV_OFF_ROUTE) {
        c->label = "BACK"; c->alarm = true;
        c->unit = prv_num_dist(c->val, n, (uint32_t)s_nav_off_dist);
      } else if (s_nav_state == NAV_FINISHED) {
        c->label = NAV_IS_TARGET ? "ARRIVED" : "FINISH"; c->unit = prv_num_dist(c->val, n, s_distance_m);
      } else if (s_nav_dist_turn >= 0) {
        c->label = s_nav_turn_dir < 0 ? "< LEFT" : "RIGHT >";
        c->unit = prv_num_dist(c->val, n, (uint32_t)s_nav_dist_turn);
      } else {
        c->label = NAV_IS_TARGET ? "TARGET" : "TO FINISH"; c->unit = prv_num_dist(c->val, n, (uint32_t)s_nav_dist_end);
      }
      break;
    default: break;
  }
}

/** Largest number font whose text fits in w x h. */
static GFont prv_fit_font(const char *txt, int w, int h, GSize *out) {
  // No value yet ("-", "-:--"): the number fonts have no readable dash.
  if (txt[0] == '-') {
    GFont g = fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD);
    *out = graphics_text_layout_get_content_size(txt, g, GRect(0, 0, 400, 120), GTextOverflowModeWordWrap, GTextAlignmentLeft);
    return g;
  }
  for (int i = 0; i < NUM_FONTS; i++) {
    GSize sz = graphics_text_layout_get_content_size(txt, s_num_fonts[i], GRect(0, 0, 400, 120),
                                                     GTextOverflowModeWordWrap, GTextAlignmentLeft);
    if (sz.w <= w && sz.h <= h) { *out = sz; return s_num_fonts[i]; }
  }
  *out = graphics_text_layout_get_content_size(txt, s_num_fonts[NUM_FONTS - 1], GRect(0, 0, 400, 120),
                                               GTextOverflowModeWordWrap, GTextAlignmentLeft);
  return s_num_fonts[NUM_FONTS - 1];
}

static GSize prv_text_size(const char *t, GFont f) {
  return graphics_text_layout_get_content_size(t, f, GRect(0, 0, 400, 120), GTextOverflowModeWordWrap, GTextAlignmentLeft);
}

/**
 * Draws a number as large as fits in area. The decimal point of the number fonts is
 * almost invisible (27.6 reads as 276), so the part after the point is drawn smaller,
 * behind a square dot of its own.
 */
static void prv_draw_value(GContext *ctx, const char *txt, GRect area, bool right, GColor fg) {
  graphics_context_set_text_color(ctx, fg);
  const char *dot = strchr(txt, '.');
  if (!dot || txt[0] == '-') {
    GSize sz;
    GFont font = prv_fit_font(txt, area.size.w, area.size.h, &sz);
    int x = right ? area.origin.x + area.size.w - sz.w : area.origin.x + (area.size.w - sz.w) / 2;
    graphics_draw_text(ctx, txt, font, GRect(x, area.origin.y + (area.size.h - sz.h) / 2 - 2, sz.w + 2, sz.h + 4),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    return;
  }
  char ip[12], fp[8];
  int n = dot - txt;
  if (n > 11) n = 11;
  memcpy(ip, txt, n); ip[n] = 0;
  snprintf(fp, sizeof(fp), "%s", dot + 1);
  // Big font for the whole part, the next smaller one (two steps) for the decimals.
  int i = 0;
  GSize s1 = {0, 0}, s2 = {0, 0};
  int ds = 0, tot = 0;
  for (; i < NUM_FONTS; i++) {
    s1 = prv_text_size(ip, s_num_fonts[i]);
    s2 = prv_text_size(fp, s_num_fonts[i + 2 < NUM_FONTS ? i + 2 : NUM_FONTS - 1]);
    ds = s1.h / 7; if (ds < 4) ds = 4;
    tot = s1.w + ds + 4 + s2.w;
    if (tot <= area.size.w && s1.h <= area.size.h) break;
  }
  if (i == NUM_FONTS) i = NUM_FONTS - 1;
  GFont big = s_num_fonts[i], small = s_num_fonts[i + 2 < NUM_FONTS ? i + 2 : NUM_FONTS - 1];
  int x = right ? area.origin.x + area.size.w - tot : area.origin.x + (area.size.w - tot) / 2;
  int y = area.origin.y + (area.size.h - s1.h) / 2 - 2;
  graphics_draw_text(ctx, ip, big, GRect(x, y, s1.w + 2, s1.h + 4), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  // Digits of these fonts end about 1/8 of the line height above the bottom of the box.
  int base = y + s1.h - s1.h / 8;
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(x + s1.w + 2, base - ds, ds, ds), 0, GCornerNone);
  graphics_draw_text(ctx, fp, small, GRect(x + s1.w + ds + 4, base - s2.h + s2.h / 8, s2.w + 2, s2.h + 4),
                     GTextOverflowModeFill, GTextAlignmentLeft, NULL);
}

static void prv_draw_no_route(GContext *ctx, GRect a);

// --- map and compass ---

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

// --- red icons: only what does not work is shown (heart rate, GPS, upload server) ---

static bool prv_hrm_ok(void) {
  if (s_hr_bpm > 0) return true;
  time_t now = time(NULL);
  HealthServiceAccessibilityMask mask = health_service_metric_accessible(HealthMetricHeartRateBPM, now, now);
  return (mask & HealthServiceAccessibilityMaskAvailable) &&
         health_service_peek_current_value(HealthMetricHeartRateBPM) > 0;
}

static void prv_draw_heart(GContext *ctx, GPoint c) {
  graphics_context_set_fill_color(ctx, C_ALARM);
  graphics_fill_circle(ctx, GPoint(c.x - 5, c.y - 3), 5);
  graphics_fill_circle(ctx, GPoint(c.x + 5, c.y - 3), 5);
  GPoint t[] = { {c.x - 10, c.y - 2}, {c.x + 10, c.y - 2}, {c.x, c.y + 9} };
  prv_fill_poly(ctx, t, 3, C_ALARM, C_ALARM);
}

static void prv_draw_pin(GContext *ctx, GPoint c) {
  graphics_context_set_fill_color(ctx, C_ALARM);
  graphics_fill_circle(ctx, GPoint(c.x, c.y - 3), 7);
  GPoint t[] = { {c.x - 6, c.y}, {c.x + 6, c.y}, {c.x, c.y + 10} };
  prv_fill_poly(ctx, t, 3, C_ALARM, C_ALARM);
  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_circle(ctx, GPoint(c.x, c.y - 3), 3);
}

static void prv_draw_upload(GContext *ctx, GPoint c) {
  GPoint t[] = { {c.x - 8, c.y - 1}, {c.x + 8, c.y - 1}, {c.x, c.y - 10} };
  prv_fill_poly(ctx, t, 3, C_ALARM, C_ALARM);
  graphics_context_set_fill_color(ctx, C_ALARM);
  graphics_fill_rect(ctx, GRect(c.x - 3, c.y - 1, 7, 6), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(c.x - 9, c.y + 7, 19, 3), 0, GCornerNone);
}

/** Red icons for what does not work, left or centred in area. Nothing when all is well.
 *  Returns whether anything was drawn. */
static bool prv_draw_alerts(GContext *ctx, GRect area, bool center) {
  bool hr = !prv_hrm_ok(), gps = !s_gps_fix, up = s_worker_status == WORKER_ERROR;
  int n = hr + gps + up;
  if (!n) return false;
  const int step = 30;
  int x = center ? area.origin.x + (area.size.w - (n - 1) * step) / 2 : area.origin.x + 14;
  int y = area.origin.y + area.size.h / 2;
  if (hr)  { prv_draw_heart(ctx, GPoint(x, y)); x += step; }
  if (gps) { prv_draw_pin(ctx, GPoint(x, y)); x += step; }
  if (up)  { prv_draw_upload(ctx, GPoint(x, y)); }
  return true;
}

#define ROT(cx, cy, rad, ang) (GPoint){ (cx) + sin_lookup(ang) * (rad) / TRIG_MAX_RATIO, \
                                       (cy) - cos_lookup(ang) * (rad) / TRIG_MAX_RATIO }

/** Moving along a route: the GPS course is known and fresh. */
static bool prv_course_ok(void) {
  return s_nav_state != NAV_NONE && s_nav_course >= 0 && time(NULL) - s_nav_course_at <= NAV_COURSE_MAX_S;
}

/** The way the rider goes. GPS course first: the watch top seldom points straight ahead
 *  on the wrist. Standing still: the compass. -1 when unknown. */
static int prv_heading_deg(void) {
  return prv_course_ok() ? s_nav_course : s_compass_deg;
}

/** "CALIBRATE" while the heading comes from a compass that is not calibrated yet. */
static void prv_draw_tune(GContext *ctx, GRect r, GTextAlignment align) {
  if (!s_compass_tune || prv_course_ok()) return;
  GFont f = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_rect(ctx, r, 0, GCornerNone);
  graphics_context_set_text_color(ctx, C_ALARM);
  graphics_draw_text(ctx, "CALIBRATE", f, GRect(r.origin.x, r.origin.y - 2, r.size.w, 18),
                     GTextOverflowModeFill, align, NULL);
}

/** Compass needle: lime (or black on white) to north, outline tail. */
static void prv_draw_needle(GContext *ctx, GPoint cc, int r, int up) {
  int32_t na = DEG_TO_TRIGANGLE((360 - up) % 360);
  GPoint north[] = { ROT(cc.x, cc.y, r, na), ROT(cc.x, cc.y, r / 3, na + TRIG_MAX_ANGLE / 4),
                     ROT(cc.x, cc.y, r / 3, na - TRIG_MAX_ANGLE / 4) };
  GPoint south[] = { ROT(cc.x, cc.y, r, na + TRIG_MAX_ANGLE / 2), ROT(cc.x, cc.y, r / 3, na + TRIG_MAX_ANGLE / 4),
                     ROT(cc.x, cc.y, r / 3, na - TRIG_MAX_ANGLE / 4) };
  prv_fill_poly(ctx, south, 3, C_BG, C_FG);
  prv_fill_poly(ctx, north, 3, C_LIME, s_light ? GColorBlack : C_LIME);
}

/** Big arrow from the centre: the way to go, screen angle clockwise from up. */
static void prv_draw_arrow(GContext *ctx, GPoint cc, int r, int deg) {
  int32_t a = DEG_TO_TRIGANGLE((deg % 360 + 360) % 360);
  int32_t side = DEG_TO_TRIGANGLE(145);
  GPoint p[] = { ROT(cc.x, cc.y, r, a), ROT(cc.x, cc.y, r * 3 / 4, a + side), ROT(cc.x, cc.y, r / 4, a + TRIG_MAX_ANGLE / 2),
                 ROT(cc.x, cc.y, r * 3 / 4, a - side) };
  prv_fill_poly(ctx, p, 4, C_LIME, s_light ? GColorBlack : C_LIME);
}

static void prv_draw_compass(GContext *ctx, GRect b) {
  int heading = prv_heading_deg();
  GPoint cc = GPoint(b.size.w / 2, b.size.h / 2 + 4);
  int r = (b.size.w < b.size.h ? b.size.w : b.size.h) / 2 - 8;
  graphics_context_set_stroke_color(ctx, C_FG);
  graphics_context_set_stroke_width(ctx, 2);
  graphics_draw_circle(ctx, cc, r);
  bool guiding = s_nav_state == NAV_ON_ROUTE || s_nav_state == NAV_OFF_ROUTE;
  if (guiding) {
    // Room for the distance above the dial.
    int hh = b.size.h - 22;
    r = (b.size.w < hh ? b.size.w : hh) / 2 - 4;
    cc = GPoint(b.size.w / 2, 22 + hh / 2);
    graphics_context_set_fill_color(ctx, C_BG);
    graphics_fill_rect(ctx, b, 0, GCornerNone);
    graphics_draw_circle(ctx, cc, r);
    // Arrow to the target (or the way back to / along the route), N on the ring.
    // Without a heading the dial is north-up.
    int up = heading < 0 ? 0 : heading;
    int32_t na = DEG_TO_TRIGANGLE((360 - up) % 360);
    GPoint np = ROT(cc.x, cc.y, r - 12, na);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "N", fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(np.x - 10, np.y - 13, 20, 20), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    prv_draw_arrow(ctx, cc, r - 16, s_nav_bearing - up);
    char d[16];
    const char *unit = prv_num_dist(d, sizeof(d), (uint32_t)s_nav_dist_end);
    char lbl[24];
    snprintf(lbl, sizeof(lbl), "%s %s", d, unit);
    graphics_context_set_text_color(ctx, C_FG);
    graphics_draw_text(ctx, lbl, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(4, 0, b.size.w - 8, 20), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    if (heading < 0) {
      graphics_context_set_text_color(ctx, C_DIM);
      graphics_draw_text(ctx, "N UP", fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                         GRect(4, 0, b.size.w - 8, 18), GTextOverflowModeFill, GTextAlignmentRight, NULL);
    }
    prv_draw_tune(ctx, GRect(2, b.size.h - 17, 66, 16), GTextAlignmentLeft);
    return;
  }
  if (heading < 0) {
    prv_draw_tune(ctx, GRect(2, b.size.h - 17, 66, 16), GTextAlignmentLeft);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "NO COMPASS", fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                       GRect(0, cc.y - 9, b.size.w, 18), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  // N on the ring, needle inside.
  int32_t na = DEG_TO_TRIGANGLE((360 - heading) % 360);
  GPoint np = ROT(cc.x, cc.y, r - 12, na);
  graphics_context_set_text_color(ctx, C_FG);
  graphics_draw_text(ctx, "N", fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(np.x - 10, np.y - 13, 20, 20), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  prv_draw_needle(ctx, cc, r - 24, heading);
  char deg[12];
  snprintf(deg, sizeof(deg), "%d", heading);
  graphics_context_set_text_color(ctx, C_DIM);
  graphics_draw_text(ctx, deg, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                     GRect(4, 2, 40, 16), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  prv_draw_tune(ctx, GRect(2, b.size.h - 17, 66, 16), GTextAlignmentLeft);
}

static bool prv_all_digits(const char *t) {
  for (const char *p = t; *p; p++) if (*p < '0' || *p > '9') return false;
  return t[0] != 0;
}

/** Junction sign: lime disc with the number, as on the posts along the road. The number is as
 *  large as fits in the disc, so it can be read while moving. */
static void prv_draw_node_sign(GContext *ctx, GPoint c, int r, const char *ref) {
  graphics_context_set_fill_color(ctx, C_LIME);
  graphics_fill_circle(ctx, c, r);
  if (s_light) {
    graphics_context_set_stroke_color(ctx, GColorBlack);
    graphics_context_set_stroke_width(ctx, 2);
    graphics_draw_circle(ctx, c, r);
  }
  bool large = r >= 40 && prv_text_size(ref, fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK)).w <= 2 * r - 12;
  GFont font = fonts_get_system_font(large ? FONT_KEY_BITHAM_30_BLACK : FONT_KEY_GOTHIC_24_BOLD);
  int fh = large ? 30 : 24, dy = large ? 4 : 6;
  if (prv_all_digits(ref)) {
    dy = 2;
    for (int i = 0; i < NUM_FONTS; i++) {
      // The corners of the digits (about 0.72 of the font size high) stay inside the disc.
      int hw = prv_text_size(ref, s_num_fonts[i]).w / 2, hh = NUM_FONT_PX[i] * 36 / 100;
      font = s_num_fonts[i]; fh = NUM_FONT_PX[i];
      if (hw * hw + hh * hh <= (r - 3) * (r - 3)) break;
    }
  }
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, ref, font, GRect(c.x - r, c.y - fh / 2 - dy, 2 * r, fh + 8),
                     GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

// The junction after the next, right-aligned at (right, cy): a large plain number without a disc or
// ring, so it is readable and the next junction stays the one that stands out. Before it "THEN", or
// a small triangle where there is no room for the word. Returns the x where it starts.
static int prv_draw_then(GContext *ctx, int right, int cy, int fi, bool word) {
  if (!s_node_next[0]) return right;
  bool digits = prv_all_digits(s_node_next);
  GFont font = digits ? s_num_fonts[fi] : fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  int fh = digits ? NUM_FONT_PX[fi] : 24;
  int w = prv_text_size(s_node_next, font).w + 2;
  graphics_context_set_text_color(ctx, C_FG);
  graphics_draw_text(ctx, s_node_next, font, GRect(right - w, cy - fh / 2 - (digits ? 2 : 6), w, fh + 8),
                     GTextOverflowModeFill, GTextAlignmentRight, NULL);
  int x = right - w - (word ? 42 : 13);
  graphics_context_set_text_color(ctx, C_DIM);
  if (word) graphics_draw_text(ctx, "THEN", fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(x, cy - 10, 38, 18),
                               GTextOverflowModeFill, GTextAlignmentRight, NULL);
  else graphics_draw_text(ctx, "\xe2\x96\xb6", s_icon_font_14, GRect(x, cy - 10, 13, 18),
                          GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  return x;
}

// Next junction: its sign, the distance, an arrow towards it and the one after it.
static void prv_draw_node(GContext *ctx, GRect b) {
  GFont small = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  GFont mid   = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  bool row = b.size.h < (b.size.w >= 150 ? 75 : 60);
  if (s_nav_state == NAV_NONE || !s_node_known) {
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, row ? "NODE" : "NEXT NODE", small, GRect(6, 2, b.size.w - 12, 18),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    if (s_nav_state == NAV_NONE) prv_draw_no_route(ctx, GRect(4, 18, b.size.w - 8, b.size.h - 20));
    else graphics_draw_text(ctx, "NO NODES", mid, GRect(0, b.size.h / 2 - 10, b.size.w, 22),
                            GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  if (!s_node_ref[0]) {
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "NEXT NODE", small, GRect(6, 2, b.size.w - 12, 18), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    graphics_context_set_text_color(ctx, C_FG);
    graphics_draw_text(ctx, "ALL PASSED", mid, GRect(0, b.size.h / 2 - 10, b.size.w, 22),
                       GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  char d[16], dist[24];
  const char *unit = prv_num_dist(d, sizeof(d), (uint32_t)s_node_dist);
  snprintf(dist, sizeof(dist), "%s %s", d, unit);
  int heading = prv_heading_deg();
  int up = heading < 0 ? 0 : heading;
  char after[16] = "";
  if (s_node_next[0]) snprintf(after, sizeof(after), "then %s", s_node_next);

  if (row && b.size.w < 150) {
    // Small box (five-box screen): sign left, distance right of it.
    int r = b.size.h / 2 - 5;
    prv_draw_node_sign(ctx, GPoint(4 + r, b.size.h / 2), r, s_node_ref);
    int x = 2 * r + 8;
    graphics_context_set_text_color(ctx, C_FG);
    graphics_draw_text(ctx, d, mid, GRect(x, b.size.h / 2 - 20, b.size.w - x - 2, 22),
                       GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, unit, small, GRect(x, b.size.h / 2, b.size.w - x - 2, 18),
                       GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  if (row) {
    // Row: sign left, arrow, distance right.
    int r = b.size.h / 2 - 3;
    if (r > 26) r = 26;
    prv_draw_node_sign(ctx, GPoint(4 + r, b.size.h / 2), r, s_node_ref);
    prv_draw_arrow(ctx, GPoint(2 * r + 26, b.size.h / 2), r - 2, s_node_bearing - up);
    // The junction after it, small at the right end (without the word, there is no room).
    int right = b.size.w - 4;
    if (s_node_next[0]) right = prv_draw_then(ctx, right, b.size.h / 2, strlen(s_node_next) > 2 ? 4 : 3, false) - 4;
    GFont df = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
    int room = right - 2 * r - 44;
    bool fits = prv_text_size(dist, df).w <= room;
    // Too tight for the unit as well: the number alone (1.24 = km, 850 = m).
    const char *shown = fits || prv_text_size(dist, mid).w <= room ? dist : d;
    graphics_context_set_text_color(ctx, C_FG);
    graphics_draw_text(ctx, shown, fits ? df : mid,
                       GRect(2 * r + 44, b.size.h / 2 - (fits ? 16 : 12), room, 28),
                       GTextOverflowModeFill, GTextAlignmentRight, NULL);
    return;
  }
  // Top line: distance, and the junction after this one on the right as a small sign.
  bool then = s_node_next[0] && b.size.h >= 90;
  bool wide = b.size.w >= 150, tall = wide && b.size.h >= 150;
  int top = then ? (tall ? 42 : 30) : 22, h = b.size.h - top;
  graphics_context_set_text_color(ctx, C_FG);
  graphics_draw_text(ctx, dist, then && !wide ? small : mid, GRect(4, then ? (wide ? 4 : 6) : 0, b.size.w - 8, 20), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  if (then) prv_draw_then(ctx, b.size.w - 4, tall ? 21 : 15, tall ? 1 : wide ? 3 : strlen(s_node_next) > 2 ? 5 : 4, wide);
  else if (s_node_next[0]) {
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, after, small, GRect(4, 2, b.size.w - 8, 18), GTextOverflowModeFill, GTextAlignmentRight, NULL);
  }
  if (b.size.w >= 150) {
    // Wide box: sign left, arrow right.
    int r = (h < b.size.w / 2 ? h : b.size.w / 2) / 2 - 4;
    prv_draw_node_sign(ctx, GPoint(b.size.w / 4 + 4, top + h / 2), r, s_node_ref);
    prv_draw_arrow(ctx, GPoint(b.size.w * 3 / 4 - 4, top + h / 2), r - 4, s_node_bearing - up);
    if (heading < 0) {
      graphics_context_set_text_color(ctx, C_DIM);
      graphics_draw_text(ctx, "N UP", small, GRect(b.size.w / 2, b.size.h - 18, b.size.w / 2 - 4, 18),
                         GTextOverflowModeFill, GTextAlignmentRight, NULL);
    }
  } else {
    // Narrow box: sign in the middle, a small arrow on its edge pointing the way.
    int r = (h < b.size.w ? h : b.size.w) / 2 - 10;
    GPoint c = GPoint(b.size.w / 2, top + h / 2);
    prv_draw_node_sign(ctx, c, r, s_node_ref);
    int32_t a = DEG_TO_TRIGANGLE((((s_node_bearing - up) % 360) + 360) % 360);
    GPoint chev[] = { ROT(c.x, c.y, r + 9, a), ROT(c.x, c.y, r + 1, a + TRIG_MAX_ANGLE / 14),
                      ROT(c.x, c.y, r + 1, a - TRIG_MAX_ANGLE / 14) };
    prv_fill_poly(ctx, chev, 3, C_FG, C_FG);
  }
}

// The route piece around the rider, turned so the way you face is up
// (GPS course while moving, else compass; north-up when neither is known).
static void prv_draw_map(GContext *ctx, GRect b) {
  if (s_nav_state == NAV_NONE) {
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "MAP", fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                       GRect(6, 2, b.size.w - 12, 18), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    prv_draw_no_route(ctx, GRect(4, 18, b.size.w - 8, b.size.h - 20));
    return;
  }
  // Top band: route name, OFF ROUTE (lime) or FINISH (inverted).
  const char *top = s_nav_name[0] ? s_nav_name : "ROUTE";
  GColor band = C_BG, txt = C_DIM;
  if (s_nav_state == NAV_OFF_ROUTE) { top = "OFF ROUTE"; band = C_LIME; txt = GColorBlack; }
  else if (s_nav_state == NAV_FINISHED) { top = "FINISH"; band = C_FG; txt = C_BG; }

  GPoint me = GPoint(b.size.w / 2, 20 + (b.size.h - 20) * 2 / 3);
  int heading = prv_heading_deg();
  int up      = heading >= 0 ? heading : 0;
  int32_t ha  = DEG_TO_TRIGANGLE(up);
  int32_t sn  = sin_lookup(ha), cs = cos_lookup(ha);
  int px      = me.y - 24;

  // Route: thick lime line on a black casing (readable on white too).
  for (int pass = 0; pass < 2; pass++) {
    graphics_context_set_stroke_color(ctx, pass ? C_LIME : GColorBlack);
    graphics_context_set_stroke_width(ctx, pass ? 5 : (s_light ? 9 : 5));
    for (int i = 1; i < s_nav_path_n; i++) {
      GPoint a = prv_map_pt(s_nav_path[2 * i - 2], s_nav_path[2 * i - 1], me, sn, cs, px);
      GPoint c = prv_map_pt(s_nav_path[2 * i],     s_nav_path[2 * i + 1], me, sn, cs, px);
      graphics_draw_line(ctx, a, c);
    }
  }
  if (s_nav_path_n >= 2 && s_nav_dist_end < NAV_MAP_M * 2) {
    GPoint e = prv_map_pt(s_nav_path[2 * s_nav_path_n - 2], s_nav_path[2 * s_nav_path_n - 1], me, sn, cs, px);
    graphics_context_set_stroke_color(ctx, C_FG);
    graphics_context_set_stroke_width(ctx, 3);
    graphics_draw_circle(ctx, e, 6);
  }
  if (s_nav_state == NAV_OFF_ROUTE) {
    int32_t a = DEG_TO_TRIGANGLE((((s_nav_bearing - up) % 360) + 360) % 360);
    GPoint chev[] = { ROT(me.x, me.y, 36, a), ROT(me.x, me.y, 22, a + TRIG_MAX_ANGLE / 12),
                      ROT(me.x, me.y, 27, a), ROT(me.x, me.y, 22, a - TRIG_MAX_ANGLE / 12) };
    prv_fill_poly(ctx, chev, 4, C_FG, C_BG);
  }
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

  // Zoom: how far ahead the top of the map is, bottom left (long SELECT changes it).
  if (b.size.h >= 80) {
    static const char *const ZL_M[]  = { "125 m", "250 m", "500 m", "1 km" };
    static const char *const ZL_YD[] = { "140 yd", "270 yd", "550 yd", "0.6 mi" };
    const char *zl = (s_imperial ? ZL_YD : ZL_M)[s_map_zoom];
    GFont zf = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
    GSize zs = prv_text_size(zl, zf);
    graphics_context_set_fill_color(ctx, C_BG);
    graphics_fill_rect(ctx, GRect(2, b.size.h - 18, zs.w + 8, 16), 3, GCornersAll);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, zl, zf, GRect(6, b.size.h - 20, zs.w + 4, 18), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  }

  // Small compass, top right under the band.
  GPoint cc = GPoint(b.size.w - 18, 38);
  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_circle(ctx, cc, 14);
  graphics_context_set_stroke_color(ctx, C_FG);
  graphics_context_set_stroke_width(ctx, 1);
  graphics_draw_circle(ctx, cc, 14);
  prv_draw_needle(ctx, cc, 11, up);
  prv_draw_tune(ctx, GRect(b.size.w - 68, 54, 66, 16), GTextAlignmentRight);

  graphics_context_set_fill_color(ctx, band);
  graphics_fill_rect(ctx, GRect(0, 0, b.size.w, 20), 0, GCornerNone);
  graphics_context_set_text_color(ctx, txt);
  graphics_draw_text(ctx, top, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD), GRect(4, 1, b.size.w - 8, 18),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}
#undef ROT

/** "No route" icon: a winding route line with a bold stroke through it. */
static void prv_draw_no_route(GContext *ctx, GRect a) {
  int sz = a.size.w < a.size.h ? a.size.w : a.size.h;
  if (sz > 70) sz = 70;
  int x = a.origin.x + (a.size.w - sz) / 2, y = a.origin.y + (a.size.h - sz) / 2;
  GPoint p[] = { GPoint(x + sz / 6, y + sz * 5 / 6), GPoint(x + sz / 3, y + sz / 2), GPoint(x + sz * 2 / 3, y + sz * 2 / 3),
                 GPoint(x + sz * 5 / 6, y + sz / 6) };
  graphics_context_set_stroke_color(ctx, C_DIM);
  graphics_context_set_stroke_width(ctx, sz > 40 ? 5 : 3);
  for (int i = 1; i < 4; i++) graphics_draw_line(ctx, p[i - 1], p[i]);
  graphics_context_set_fill_color(ctx, C_DIM);
  graphics_fill_circle(ctx, p[0], sz > 40 ? 5 : 3);
  graphics_context_set_stroke_color(ctx, C_FG);
  graphics_context_set_stroke_width(ctx, sz > 40 ? 3 : 2);
  graphics_draw_circle(ctx, p[3], sz > 40 ? 6 : 4);
  // Strike-through, with a background-coloured edge so it stands out from the line.
  graphics_context_set_stroke_color(ctx, C_BG);
  graphics_context_set_stroke_width(ctx, sz > 40 ? 9 : 6);
  graphics_draw_line(ctx, GPoint(x + sz / 8, y + sz / 8), GPoint(x + sz * 7 / 8, y + sz * 7 / 8));
  graphics_context_set_stroke_color(ctx, C_FG);
  graphics_context_set_stroke_width(ctx, sz > 40 ? 5 : 3);
  graphics_draw_line(ctx, GPoint(x + sz / 8, y + sz / 8), GPoint(x + sz * 7 / 8, y + sz * 7 / 8));
}

// Next stop: its name, the distance and an arrow towards it.
static void prv_draw_stop(GContext *ctx, GRect b) {
  GFont small = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  GFont mid   = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont big   = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  bool row = b.size.h < 60;
  if (s_nav_state == NAV_NONE || !s_stop_known || !s_stop_name[0]) {
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, row ? "STOP" : "NEXT STOP", small, GRect(6, 2, b.size.w - 12, 18),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    if (s_nav_state == NAV_NONE) { prv_draw_no_route(ctx, GRect(4, 18, b.size.w - 8, b.size.h - 20)); return; }
    graphics_context_set_text_color(ctx, s_stop_known ? C_FG : C_DIM);
    graphics_draw_text(ctx, s_stop_known ? "ALL PASSED" : "NO STOPS", mid, GRect(0, b.size.h / 2 - 10, b.size.w, 22),
                       GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    return;
  }
  char d[16], dist[24];
  if (s_stop_dist <= 50) snprintf(dist, sizeof(dist), "HERE");
  else { const char *unit = prv_num_dist(d, sizeof(d), (uint32_t)s_stop_dist); snprintf(dist, sizeof(dist), "%s %s", d, unit); }
  int heading = prv_heading_deg();
  int up = heading < 0 ? 0 : heading;
  if (row) {
    // Row: arrow left; the name on top, the distance under it, so a long name still fits.
    int r = b.size.h / 2 - 6;
    prv_draw_arrow(ctx, GPoint(6 + r, b.size.h / 2), r, s_stop_bearing - up);
    int x = 2 * r + 16, y = b.size.h / 2 - 22;
    graphics_context_set_text_color(ctx, C_FG);
    graphics_draw_text(ctx, s_stop_name, mid, GRect(x, y, b.size.w - x - 4, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, dist, mid, GRect(x, y + 20, b.size.w - x - 4, 22),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    return;
  }
  // Box: label and distance on top, the name below (two lines at most), the arrow in what is left.
  graphics_context_set_text_color(ctx, C_DIM);
  graphics_draw_text(ctx, "STOP", small, GRect(6, 2, 60, 18), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  graphics_context_set_text_color(ctx, C_FG);
  graphics_draw_text(ctx, dist, mid, GRect(40, 0, b.size.w - 44, 20), GTextOverflowModeFill, GTextAlignmentRight, NULL);
  GFont nf = b.size.w >= 150 ? big : mid;
  int lh = b.size.w >= 150 ? 26 : 20;
  GRect nr = GRect(4, 20, b.size.w - 8, 2 * lh + 2);
  GSize ns = graphics_text_layout_get_content_size(s_stop_name, nf, nr, GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
  graphics_draw_text(ctx, s_stop_name, nf, nr, GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  int top = 22 + (ns.h < nr.size.h ? ns.h : nr.size.h), h = b.size.h - top - 2;
  int r = (h < b.size.w ? h : b.size.w) / 2 - 2;
  if (r >= 10) prv_draw_arrow(ctx, GPoint(b.size.w / 2, top + h / 2), r, s_stop_bearing - up);
}

// --- junction reached card ---

static void prv_node_pop_update(Layer *layer, GContext *ctx) {
  if (!s_node_reached[0]) return;
  GRect b = layer_get_bounds(layer);
  GFont small = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont big   = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  // Top: lime band "AT JUNCTION" with the junction just reached and a tick.
  graphics_context_set_fill_color(ctx, C_LIME);
  graphics_fill_rect(ctx, GRect(0, 0, b.size.w, 50), 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, "AT JUNCTION", small, GRect(8, 2, 120, 22), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, s_node_reached, s_num_fonts[4], GRect(8, 18, 100, 32), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 5);
  graphics_draw_line(ctx, GPoint(150, 26), GPoint(162, 38));
  graphics_draw_line(ctx, GPoint(162, 38), GPoint(184, 12));
  if (!s_node_ref[0]) {
    // That was the last one.
    graphics_context_set_text_color(ctx, C_FG);
    graphics_draw_text(ctx, "LAST JUNCTION", big, GRect(0, 90, b.size.w, 30), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "follow the route to the finish", small, GRect(10, 122, b.size.w - 20, 44),
                       GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
    return;
  }
  // Below: NEXT, the next junction big, the arrow towards it, the distance and the one after.
  graphics_context_set_text_color(ctx, C_DIM);
  graphics_draw_text(ctx, "NEXT", small, GRect(8, 54, 80, 22), GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  prv_draw_then(ctx, b.size.w - 8, 68, 2, true);
  int heading = prv_heading_deg();
  int up = heading < 0 ? 0 : heading;
  int r = 48;
  prv_draw_node_sign(ctx, GPoint(8 + r, 80 + r), r, s_node_ref);
  prv_draw_arrow(ctx, GPoint(150, 80 + r - 8), 34, s_node_bearing - up);
  char d[16], dist[24];
  const char *unit = prv_num_dist(d, sizeof(d), (uint32_t)s_node_dist);
  snprintf(dist, sizeof(dist), "%s %s", d, unit);
  graphics_context_set_text_color(ctx, C_FG);
  graphics_draw_text(ctx, dist, big, GRect(108, 80 + 2 * r - 30, b.size.w - 112, 30), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
}

static void prv_node_pop_close(void) {
  if (s_node_pop_timer) { app_timer_cancel(s_node_pop_timer); s_node_pop_timer = NULL; }
  s_node_reached[0] = 0;
  if (s_node_pop) layer_set_hidden(s_node_pop, true);
  if (!prv_page_has(s_page, F_MAP, F_COMPASS) && !prv_page_has(s_page, F_NODE, F_STOP)) prv_compass_stop();
}

static void prv_node_pop_done(void *ctx) { s_node_pop_timer = NULL; prv_node_pop_close(); }

static void prv_node_pop_show(const char *reached) {
  snprintf(s_node_reached, sizeof(s_node_reached), "%s", reached);
  if (s_node_pop_timer) app_timer_cancel(s_node_pop_timer);
  s_node_pop_timer = app_timer_register(10000, prv_node_pop_done, NULL);
  if (s_node_pop) { layer_set_hidden(s_node_pop, false); layer_mark_dirty(s_node_pop); }
  prv_compass_start();   // the arrow follows the way you face
}

// --- one box ---

static void prv_cell_update(Layer *layer, GContext *ctx) {
  int idx = *(int *)layer_get_data(layer);
  GRect b = layer_get_bounds(layer);
  int f = s_pages[s_page].f[idx];

  if (f == F_MAP)          prv_draw_map(ctx, b);
  else if (f == F_COMPASS) prv_draw_compass(ctx, b);
  else if (f == F_NODE)    prv_draw_node(ctx, b);
  else if (f == F_STOP)    prv_draw_stop(ctx, b);
  else if (f != F_NONE) {
    CellText c;
    prv_field_text(f, &c);
    GColor fg = C_FG, dim = C_DIM;
    if (c.alarm) {
      graphics_context_set_fill_color(ctx, C_LIME);
      graphics_fill_rect(ctx, b, 0, GCornerNone);
      fg = GColorBlack; dim = GColorBlack;
    }
    bool no_route = prv_field_needs_route(f) && s_nav_state == NAV_NONE;
    char label[24];
    snprintf(label, sizeof(label), c.unit[0] && !no_route ? "%s %s" : "%s", c.label, c.unit);
    if (b.size.h < 60 && b.size.w >= 150) {
      // Row: label left, number right.
      graphics_context_set_text_color(ctx, dim);
      graphics_draw_text(ctx, label, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                         GRect(6, b.size.h / 2 - 10, 80, 18), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      if (no_route) prv_draw_no_route(ctx, GRect(b.size.w - 60, 4, 54, b.size.h - 8));
      else prv_draw_value(ctx, c.val, GRect(86, 0, b.size.w - 92, b.size.h), true, fg);
    } else {
      // Box: label top left, number centred below it.
      graphics_context_set_text_color(ctx, dim);
      graphics_draw_text(ctx, label, fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                         GRect(6, 2, b.size.w - 12, 18), GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      if (no_route) prv_draw_no_route(ctx, GRect(4, 20, b.size.w - 8, b.size.h - 24));
      else prv_draw_value(ctx, c.val, GRect(4, 18, b.size.w - 8, b.size.h - 20), false, fg);
    }
  }

  // Thin lines between boxes.
  GRect fr = layer_get_frame(layer);
  graphics_context_set_stroke_color(ctx, C_FAINT);
  graphics_context_set_stroke_width(ctx, 1);
  if (fr.origin.x + fr.size.w < 200) graphics_draw_line(ctx, GPoint(b.size.w - 1, 0), GPoint(b.size.w - 1, b.size.h - 1));
  if (fr.origin.y + fr.size.h < 206) graphics_draw_line(ctx, GPoint(0, b.size.h - 1), GPoint(b.size.w - 1, b.size.h - 1));
}

// --- status line ---

static bool s_only_one = false;          // DOWN pressed with only one screen
static AppTimer *s_only_one_timer = NULL;


static void prv_status_update(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  GFont font = s_icon_font_14;
  const char *msg = NULL;
  char buf[40];
  bool band = false;

  if (s_state == STATE_UPLOADING || s_state == STATE_DONE) msg = s_wk_status_buf;
  else if (s_cancel_armed) { msg = "Hold BACK again: discard"; band = true; }
  else if (s_up_armed) { msg = "Press UP again to stop"; band = true; }
  else if (s_only_one) {
    // Say why there is nothing to switch to: no screens received, or the others need a route.
    snprintf(buf, sizeof(buf), "1 screen - add more in app");
    msg = buf; band = true;
  }
  else if (s_state == STATE_PAUSED) { msg = "PAUSED  \xe2\x96\xb6"; band = true; }
  else prv_draw_alerts(ctx, GRect(0, 0, b.size.w - 40, b.size.h), false);   // nothing when all works
  if (band) {
    graphics_context_set_fill_color(ctx, C_LIME);
    graphics_fill_rect(ctx, b, 0, GCornerNone);
  }
  graphics_context_set_text_color(ctx, band ? GColorBlack : (s_state == STATE_DONE ? C_FG : C_DIM));
  if (msg) graphics_draw_text(ctx, msg, font, GRect(4, 2, b.size.w - 40, 18), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentLeft, NULL);

  // Page dots, right.
  int total = prv_visible_count(), cur = 0, k = 0;
  for (int p = 0; p < s_page_n; p++) if (prv_page_visible(p)) { if (p == s_page) cur = k; k++; }
  if (total > 1) {
    for (int i = 0; i < total; i++) {
      GPoint d = GPoint(b.size.w - 8 - (total - 1 - i) * 9, b.size.h / 2);
      graphics_context_set_fill_color(ctx, band ? GColorBlack : (i == cur ? C_FG : C_FAINT));
      if (i == cur) graphics_fill_circle(ctx, d, 3); else graphics_fill_circle(ctx, d, 2);
    }
  }
}

// --- building a page ---

static void prv_compass_handler(CompassHeadingData data) {
  int prev = s_compass_deg;
  bool prev_tune = s_compass_tune;
  s_compass_tune = data.compass_status == CompassStatusDataInvalid || data.compass_status == CompassStatusCalibrating;
  if (data.compass_status >= CompassStatusCalibrating) {
    // magnetic_heading grows counter-clockwise (north is at +heading on screen, see
    // tools/compass-test), so the direction the watch top points to is 360 - heading.
    int mh = (int)TRIGANGLE_TO_DEG(data.magnetic_heading);
    s_compass_deg = (360 - mh) % 360;
  } else {
    s_compass_deg = -1;
  }
  if ((s_compass_deg != prev || s_compass_tune != prev_tune) && s_cells_root) layer_mark_dirty(s_cells_root);
  if (s_compass_deg != prev && s_node_pop && s_node_reached[0]) layer_mark_dirty(s_node_pop);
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
  s_compass_tune = false;
}

static void prv_build_page(void) {
  if (!s_cells_root) return;
  for (int i = 0; i < s_cell_count; i++) layer_destroy(s_cell_layers[i]);
  s_cell_count = 0;
  if (!prv_page_visible(s_page) && prv_visible_count() > 0) {
    for (int p = 0; p < s_page_n; p++) if (prv_page_visible(p)) { s_page = p; break; }
  }
  GRect r[CELLS];
  int n = prv_layout_cells(s_pages[s_page].layout, r);
  for (int i = 0; i < n; i++) {
    s_cell_layers[i] = layer_create_with_data(r[i], sizeof(int));
    *(int *)layer_get_data(s_cell_layers[i]) = i;
    layer_set_update_proc(s_cell_layers[i], prv_cell_update);
    layer_add_child(s_cells_root, s_cell_layers[i]);
  }
  s_cell_count = n;
  if ((prv_page_has(s_page, F_MAP, F_COMPASS) || prv_page_has(s_page, F_NODE, F_STOP)) &&
      window_stack_get_top_window() == s_workout_win) prv_compass_start();
  else prv_compass_stop();
  layer_mark_dirty(s_cells_root);
}

static void prv_goto_page(int p) {
  if (p == s_page) return;
  s_page = p;
  persist_write_int(PERSIST_KEY_PAGE, p);
  prv_build_page();
}

static void update_workout_display(void) {
  if (s_node_pop && s_node_reached[0]) layer_mark_dirty(s_node_pop);
  if (s_cells_root) layer_mark_dirty(s_cells_root);
  if (s_status_layer) layer_mark_dirty(s_status_layer);
  prv_sel_busy_refresh();
}

static void prv_only_one_done(void *ctx) { s_only_one = false; s_only_one_timer = NULL; update_workout_display(); }

static void prv_next_page(void) {
  if (prv_visible_count() < 2) {
    // Nothing to switch to: say so instead of doing nothing.
    s_only_one = true;
    if (s_only_one_timer) app_timer_cancel(s_only_one_timer);
    s_only_one_timer = app_timer_register(2500, prv_only_one_done, NULL);
    vibes_short_pulse();
    update_workout_display();
    return;
  }
  for (int k = 1; k <= s_page_n; k++) {
    int p = (s_page + k) % s_page_n;
    if (prv_page_visible(p)) { prv_goto_page(p); break; }
  }
  update_workout_display();
}

// --- settings from the phone ---
// SCREENS = [version, flags, n, (layout, f0..f3) x n] in version 1 (at most 5 pages),
// [2, flags, n, (layout, f0..f4) x n] in version 2 (five boxes, at most 10 pages).

static bool prv_screens_from_bytes(const uint8_t *d, int len) {
  if (len < 3 || (d[0] != 1 && d[0] != 2)) return false;
  int cells = d[0] == 2 ? 5 : 4;
  int n = d[2];
  if (n < 1 || n > MAX_PAGES || len < 3 + n * (1 + cells)) return false;
  for (int p = 0; p < n; p++) {
    const uint8_t *q = d + 3 + p * (1 + cells);
    if (q[0] < 1 || q[0] >= L_COUNT) return false;
    for (int i = 0; i < cells; i++) if (q[1 + i] >= F_COUNT) return false;
  }
  s_light  = d[1] & 1;
  s_nodes  = (d[1] & 2) != 0;
  s_page_n = n;
  for (int p = 0; p < n; p++) {
    const uint8_t *q = d + 3 + p * (1 + cells);
    s_pages[p].layout = q[0];
    for (int i = 0; i < CELLS; i++) s_pages[p].f[i] = i < cells ? q[1 + i] : F_NONE;
  }
  if (s_page >= s_page_n) s_page = 0;
  // Extras after the pages (newer phone app): max. heart rate, target pace (2 bytes, little
  // endian, s per km), flags bit 2 = splits. An older phone sends none: keep the defaults.
  int x = 3 + n * (1 + cells);
  if (len >= x + 3) {
    if (d[x] >= 120) s_max_hr = d[x];
    s_target_pace = d[x + 1] | (d[x + 2] << 8);
    s_splits = (d[1] & 4) != 0;
  }
  return true;
}

static void prv_apply_theme(void) {
  s_col_bg     = s_light ? GColorWhite : GColorBlack;
  s_col_fg     = s_light ? GColorBlack : GColorWhite;
  s_col_dim    = s_light ? GColorDarkGray : GColorLightGray;
  s_col_faint  = s_light ? GColorLightGray : GColorDarkGray;
  s_col_accent = s_light ? GColorBlack : s_col_lime;
  s_col_alarm  = s_light ? GColorDarkCandyAppleRed : GColorRed;
  if (s_select_win)  window_set_background_color(s_select_win, C_BG);
  if (s_route_win)   window_set_background_color(s_route_win, C_BG);
  if (s_rdet_win)    window_set_background_color(s_rdet_win, C_BG);
  if (s_opt_win)     window_set_background_color(s_opt_win, C_BG);
  if (s_rdet_layer)  layer_mark_dirty(s_rdet_layer);
  if (s_workout_win) window_set_background_color(s_workout_win, C_BG);
  // Text layers and the route menu keep the colours they were given: set them again.
  if (s_select_win && window_is_loaded(s_select_win)) {
    text_layer_set_text_color(s_sel_title, C_FG);
    text_layer_set_text_color(s_sel_sport, C_ACCENT);
    text_layer_set_text_color(s_sel_route, C_DIM);
    text_layer_set_text_color(s_sel_gps, C_DIM);
    text_layer_set_text_color(s_sel_up_hint, C_DIM);
    text_layer_set_text_color(s_sel_sel_hint, C_DIM);
    text_layer_set_text_color(s_sel_dn_hint, C_DIM);
    layer_mark_dirty(window_get_root_layer(s_select_win));
  }
  if (s_route_menu) {
    menu_layer_set_normal_colors(s_route_menu, C_BG, C_FG);
    layer_mark_dirty(menu_layer_get_layer(s_route_menu));
  }
  if (s_workout_win && window_is_loaded(s_workout_win))
    layer_mark_dirty(window_get_root_layer(s_workout_win));
}

/** THEME from the phone: accent r, g, b and number font family; kept for the next start. */
static void prv_theme_apply(const uint8_t *b) {
  GColor lime = GColorFromRGB(b[0], b[1], b[2]);
  int fam = b[3] < NUM_FAMILIES ? b[3] : 0;
  if (gcolor_equal(lime, s_col_lime) && fam == s_num_family) return;
  uint8_t keep[4] = { b[0], b[1], b[2], (uint8_t)fam };
  persist_write_data(PERSIST_KEY_THEME, keep, sizeof(keep));
  s_col_lime = lime;
  if (fam != s_num_family) { prv_num_fonts_unload(); s_num_family = fam; prv_num_fonts_load(); }
  prv_apply_theme();
  if (s_route_menu) menu_layer_set_highlight_colors(s_route_menu, C_LIME, GColorBlack);
  if (s_opt_menu) { menu_layer_set_highlight_colors(s_opt_menu, C_LIME, GColorBlack); layer_mark_dirty(menu_layer_get_layer(s_opt_menu)); }
  if (s_cells_root) layer_mark_dirty(s_cells_root);
  if (s_status_layer) layer_mark_dirty(s_status_layer);
}

static void prv_screens_apply(DictionaryIterator *iter) {
  Tuple *t = dict_find(iter, MESSAGE_KEY_SCREENS);
  if (!t || t->type != TUPLE_BYTE_ARRAY) return;
  if (!prv_screens_from_bytes(t->value->data, t->length)) return;
  persist_write_data(PERSIST_KEY_SCREENS, t->value->data, t->length);
  prv_apply_theme();
  prv_build_page();
  update_workout_display();
  Window *top = window_stack_get_top_window();
  if (top) layer_mark_dirty(window_get_root_layer(top));
}

// Junction mode applies only while a route with junctions is being followed.
static bool prv_node_mode(void) { return s_nodes && s_node_known && s_nav_state != NAV_NONE; }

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
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_COURSE)))   { s_nav_course    = t->value->int16; s_nav_course_at = time(NULL); }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_PATH))) {
    int n = t->length / 4;
    if (n > NAV_PATH_MAX) n = NAV_PATH_MAX;
    memcpy(s_nav_path, t->value->data, n * 4);   // int16 little-endian pairs, same as ARM
    s_nav_path_n = n;
  }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_ROUTE_NAME)))
    snprintf(s_nav_name, sizeof(s_nav_name), "%s", t->value->cstring);
  char prev_node[9];
  snprintf(prev_node, sizeof(prev_node), "%s", s_node_ref);
  bool had_node = s_node_known;
  if (s_nav_state == NAV_NONE) { s_node_known = false; s_node_ref[0] = 0; s_node_next[0] = 0; }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_NODE)) && t->type == TUPLE_CSTRING) {
    // "<ref>\t<next ref>"; "" when all junctions are passed.
    const char *v = t->value->cstring;
    const char *tab = strchr(v, '\t');
    int n = tab ? (int)(tab - v) : (int)strlen(v);
    if (n > 8) n = 8;
    memcpy(s_node_ref, v, n); s_node_ref[n] = 0;
    snprintf(s_node_next, sizeof(s_node_next), "%s", tab ? tab + 1 : "");
    s_node_known = true;
  }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_NODE_DIST)))    s_node_dist    = t->value->int32;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_NODE_BEARING))) s_node_bearing = t->value->int16;
  // Reached a junction: three short buzzes, the box now shows the next one.
  if (s_state == STATE_ACTIVE && had_node && s_node_known && strcmp(prev_node, s_node_ref) != 0) {
    static const uint32_t seg[] = { 120, 100, 120, 100, 120 };
    vibes_enqueue_custom_pattern((VibePattern){ .durations = seg, .num_segments = 5 });
    if (prev_node[0]) prv_node_pop_show(prev_node);
  }

  // Alerts, once per event (only while recording).
  if (s_state == STATE_ACTIVE && prev_state != NAV_NONE) {
    if (s_nav_state == NAV_OFF_ROUTE && prev_state != NAV_OFF_ROUTE) {
      static const uint32_t seg[] = { 400, 150, 400 };
      vibes_enqueue_custom_pattern((VibePattern){ .durations = seg, .num_segments = 3 });
    } else if (s_nav_state == NAV_ON_ROUTE && prev_state == NAV_OFF_ROUTE) {
      vibes_short_pulse();
    } else if (s_nav_state == NAV_FINISHED && prev_state != NAV_FINISHED) {
      static const uint32_t fin[] = { 500, 200, 500, 200, 500 };   // three long: finish
      vibes_enqueue_custom_pattern((VibePattern){ .durations = fin, .num_segments = 5 });
    } else if (!prv_node_mode() && s_nav_state == NAV_ON_ROUTE && s_nav_dist_turn >= 0 &&
               s_nav_dist_turn < NAV_TURN_WARN_M && (prev_turn < 0 || prev_turn >= NAV_TURN_WARN_M)) {
      vibes_double_pulse();
    }
  }

  // Route pages appear or disappear with the route.
  if ((prev_state == NAV_NONE) != (s_nav_state == NAV_NONE)) prv_build_page();
  if (prv_node_mode()) {
    // Junction route: the next junction stays in front, also off route (its arrow points the way).
    bool start = !had_node || prev_state == NAV_NONE;
    if ((start || (s_nav_state == NAV_OFF_ROUTE && prev_state != NAV_OFF_ROUTE)) && !prv_page_has(s_page, F_NODE, F_NODE_DIST)) {
      for (int p = 0; p < s_page_n; p++) if (prv_page_has(p, F_NODE, F_NODE_DIST)) { prv_goto_page(p); break; }
    }
  } else if (s_nav_state == NAV_OFF_ROUTE && prev_state != NAV_OFF_ROUTE && !prv_page_has(s_page, F_MAP, F_NEXT_TURN)) {
    // Off route: jump to a page that shows the way back, if this one does not.
    for (int p = 0; p < s_page_n; p++) if (prv_page_has(p, F_MAP, F_NEXT_TURN)) { prv_goto_page(p); break; }
  }
  update_workout_display();
}

// --- stops ---

static void prv_banner_done(void *ctx) {
  s_banner_timer = NULL;
  s_banner_alert = 0;
  if (s_banner_layer) layer_set_hidden(s_banner_layer, true);
}

// Lime band in the middle of the screen: what happened, and the stop's name.
static void prv_banner_update(Layer *layer, GContext *ctx) {
  if (!s_banner_alert) return;
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, C_LIME);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  graphics_context_set_stroke_color(ctx, GColorBlack);
  graphics_context_set_stroke_width(ctx, 3);
  graphics_draw_line(ctx, GPoint(0, 1), GPoint(b.size.w, 1));
  graphics_draw_line(ctx, GPoint(0, b.size.h - 2), GPoint(b.size.w, b.size.h - 2));
  const char *what = s_banner_alert == BANNER_SPLIT ? s_banner_title :
                     s_banner_alert == STOP_NEAR    ? "STOP IN 500 M" :
                     s_banner_alert == STOP_ARRIVED ? "ARRIVED" :
                     s_banner_alert == STOP_PAUSED  ? "PAUSED AT STOP" : "RIDING ON";
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, what, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD), GRect(8, 4, b.size.w - 16, 22),
                     GTextOverflowModeFill, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, s_banner_name, fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD), GRect(8, 24, b.size.w - 16, 62),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
}

// Every full km (mile): two short buzzes and the time it took, in the lime band.
static void prv_check_split(void) {
  if (s_state != STATE_ACTIVE && s_state != STATE_PAUSED) return;
  uint32_t unit_m = s_imperial ? 1609 : 1000;
  int done = (int)(s_distance_m / unit_m);
  uint32_t el = get_elapsed();
  if (s_split_n < 0) { s_split_n = done; s_split_el = el; return; }   // reopened mid-ride: no burst
  if (done <= s_split_n) return;
  s_last_split = (el - s_split_el) / (uint32_t)(done - s_split_n);
  s_split_n = done; s_split_el = el;
  if (!s_splits) return;
  static const uint32_t seg[] = { 120, 100, 120 };
  vibes_enqueue_custom_pattern((VibePattern){ .durations = seg, .num_segments = 3 });
  snprintf(s_banner_title, sizeof(s_banner_title), "%s %d", s_imperial ? "MILE" : "KM", done);
  snprintf(s_banner_name, sizeof(s_banner_name), "%lu:%02lu", (unsigned long)(s_last_split / 60), (unsigned long)(s_last_split % 60));
  s_banner_alert = BANNER_SPLIT;
  if (s_banner_timer) app_timer_cancel(s_banner_timer);
  s_banner_timer = app_timer_register(5000, prv_banner_done, NULL);
  if (s_banner_layer) { layer_set_hidden(s_banner_layer, false); layer_mark_dirty(s_banner_layer); }
}

static void prv_stop_apply(DictionaryIterator *iter) {
  Tuple *t = dict_find(iter, MESSAGE_KEY_NAV_STATE);
  if (t && t->value->int8 == NAV_NONE) { s_stop_known = false; s_stop_name[0] = 0; }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_STOP)) && t->type == TUPLE_CSTRING) {
    snprintf(s_stop_name, sizeof(s_stop_name), "%s", t->value->cstring);
    s_stop_known = true;
  }
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_STOP_DIST)))    s_stop_dist    = t->value->int32;
  if ((t = dict_find(iter, MESSAGE_KEY_NAV_STOP_BEARING))) s_stop_bearing = t->value->int16;
  t = dict_find(iter, MESSAGE_KEY_NAV_STOP_ALERT);
  if (!t || s_state == STATE_SELECT) return;
  int alert = t->value->int8;
  if (alert < STOP_NEAR || alert > STOP_RESUMED) return;
  if (alert == STOP_NEAR) {
    static const uint32_t seg[] = { 200, 120, 600 };   // short, long: a stop is coming
    vibes_enqueue_custom_pattern((VibePattern){ .durations = seg, .num_segments = 3 });
  } else if (alert == STOP_ARRIVED) {
    vibes_long_pulse();
  } else {
    vibes_short_pulse();   // same as pressing pause or resume
  }
  s_banner_alert = alert;
  snprintf(s_banner_name, sizeof(s_banner_name), "%s", s_stop_name);
  if (s_banner_timer) app_timer_cancel(s_banner_timer);
  s_banner_timer = app_timer_register(alert == STOP_RESUMED ? 4000 : 8000, prv_banner_done, NULL);
  if (s_banner_layer) { layer_set_hidden(s_banner_layer, false); layer_mark_dirty(s_banner_layer); }
}

// === Main screen during a ride ===
// A band in the "on" colour (white, black in light) says a ride is running: ACTIVE or
// PAUSED, the sport, time, distance and the route. SELECT opens the ride, UP twice stops
// it, DOWN opens the options: another route, screen set, light on look (long DOWN: light/dark). BACK leaves the app; the ride keeps running.

static void prv_sel_busy_refresh(void) {
  if (!s_sel_busy) return;
  bool show = s_state != STATE_SELECT;
  layer_set_hidden(s_sel_busy, !show);
  if (show) layer_mark_dirty(s_sel_busy);
}

static void prv_sel_busy_update(Layer *layer, GContext *ctx) {
  static const char *sports[] = {"CYCLING", "RUNNING", "WALKING"};
  GRect b = layer_get_bounds(layer);
  int w = b.size.w;
  GFont f18b = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  GFont f24b = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  GFont f18  = fonts_get_system_font(FONT_KEY_GOTHIC_18);
  char buf[40], num[16];

  graphics_context_set_fill_color(ctx, C_BG);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  // The band: what is running, pressed in (DESIGN.md "on").
  const int band_h = 140;
  graphics_context_set_fill_color(ctx, C_FG);
  graphics_fill_rect(ctx, GRect(0, 0, w, band_h), 0, GCornerNone);
  graphics_context_set_text_color(ctx, C_BG);
  const char *what = s_state == STATE_PAUSED ? "PAUSED" :
                     s_state == STATE_ACTIVE ? "ACTIVE" : "SAVING";
  snprintf(buf, sizeof(buf), "%s \xc2\xb7 %s", what, sports[s_sport]);
  if (s_state == STATE_ACTIVE) {
    graphics_context_set_fill_color(ctx, C_BG);
    graphics_fill_circle(ctx, GPoint(14, 18), 5);   // recording dot
  } else if (s_state == STATE_PAUSED) {
    graphics_context_set_fill_color(ctx, C_BG);
    graphics_fill_rect(ctx, GRect(9, 12, 4, 12), 0, GCornerNone);
    graphics_fill_rect(ctx, GRect(16, 12, 4, 12), 0, GCornerNone);
  }
  graphics_draw_text(ctx, buf, f18b, GRect(26, 6, w - 50, 22), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentLeft, NULL);

  // Time, as large as fits.
  uint32_t el = get_elapsed();
  unsigned long h = el / 3600, m = (el % 3600) / 60, sec = el % 60;
  if (h) snprintf(num, sizeof(num), "%lu:%02lu:%02lu", h, m, sec); else snprintf(num, sizeof(num), "%02lu:%02lu", m, sec);
  prv_draw_value(ctx, num, GRect(8, 30, w - 40, 50), false, C_BG);

  // Distance, and the route (or target) being followed.
  const char *unit = prv_num_dist(num, sizeof(num), s_distance_m);
  snprintf(buf, sizeof(buf), "%s %s", num, unit);
  graphics_context_set_text_color(ctx, C_BG);
  graphics_draw_text(ctx, buf, f24b, GRect(8, 82, w - 40, 28), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
  if (s_nav_state != NAV_NONE && s_nav_name[0]) {
    graphics_draw_text(ctx, s_nav_name, f18, GRect(8, 110, w - 40, 22), GTextOverflowModeTrailingEllipsis,
                       GTextAlignmentCenter, NULL);
  } else if (s_nav_state == NAV_NONE) {
    graphics_draw_text(ctx, "No route", f18, GRect(8, 110, w - 40, 22), GTextOverflowModeTrailingEllipsis,
                       GTextAlignmentCenter, NULL);
  }

  // Button hints in the band: UP stops (square), SELECT opens (triangle).
  graphics_context_set_text_color(ctx, C_BG);
  graphics_draw_text(ctx, "\xe2\x96\xa0", s_icon_font_14, GRect(w - 20, 42, 20, 24),
                     GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, "\xe2\x96\xb6", s_icon_font_14, GRect(w - 20, 101, 20, 24),
                     GTextOverflowModeFill, GTextAlignmentCenter, NULL);

  if (s_up_armed) {
    // Asked "stop?": lime band, as on the ride screen.
    graphics_context_set_fill_color(ctx, C_LIME);
    graphics_fill_rect(ctx, GRect(0, band_h + 4, w, 50), 0, GCornerNone);
    graphics_context_set_text_color(ctx, GColorBlack);
    graphics_draw_text(ctx, "Press UP again to stop", f18b, GRect(8, band_h + 6, w - 16, 46),
                       GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL);
  } else if (s_state == STATE_ACTIVE || s_state == STATE_PAUSED) {
    // Labels next to the buttons: open (SELECT is in the band), at DOWN the options.
    graphics_context_set_text_color(ctx, C_FG);
    const char *lab = s_set_n > 1 ? (prv_can_switch_route() ? "ROUTE \xc2\xb7 SCREENS" : "SCREENS")
                                  : "OPTIONS";
    graphics_draw_text(ctx, lab, f18b, GRect(8, 158, w - 34, 22),
                       GTextOverflowModeFill, GTextAlignmentRight, NULL);
    graphics_context_set_text_color(ctx, C_DIM);
    graphics_draw_text(ctx, "\xe2\x96\xbc", s_icon_font_14, GRect(w - 20, 161, 20, 24),
                       GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  }

  // Bottom: red icons only for what does not work (heart rate, GPS, upload).
  prv_draw_alerts(ctx, GRect(0, 198, w, 24), true);
}

/** Light/dark from the watch (long DOWN):
 *  applied at once to every screen, kept on the watch and told to the phone. */
static void prv_toggle_light(void) {
  s_light = !s_light;
  uint8_t buf[3 + MAX_PAGES * (1 + CELLS) + 3];   // + extras: max. heart rate, target pace
  int len = persist_get_size(PERSIST_KEY_SCREENS);
  if (len > 0 && len <= (int)sizeof(buf)) {
    persist_read_data(PERSIST_KEY_SCREENS, buf, len);
  } else {
    // Never received screens from the phone: store the defaults in use.
    buf[0] = 2; buf[1] = s_nodes ? 2 : 0; buf[2] = (uint8_t)s_page_n;
    for (int p = 0; p < s_page_n; p++) {
      buf[3 + p * (1 + CELLS)] = s_pages[p].layout;
      for (int i = 0; i < CELLS; i++) buf[4 + p * (1 + CELLS) + i] = s_pages[p].f[i];
    }
    len = 3 + s_page_n * (1 + CELLS);
  }
  buf[1] = (buf[1] & ~1) | (s_light ? 1 : 0);
  persist_write_data(PERSIST_KEY_SCREENS, buf, len);
  prv_apply_theme();
  update_workout_display();
  vibes_short_pulse();

  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) == APP_MSG_OK) {
    dict_write_int8(iter, MESSAGE_KEY_SCREENS_LIGHT, s_light ? 1 : 0);
    app_message_outbox_send();
  }
}

// === Workout window ===

static void prv_workout_load(Window *win) {
  Layer *root = window_get_root_layer(win);
  s_cells_root = layer_create(GRect(0, 0, 200, 206));
  layer_add_child(root, s_cells_root);
  s_status_layer = layer_create(GRect(0, 206, 200, 22));
  layer_set_update_proc(s_status_layer, prv_status_update);
  layer_add_child(root, s_status_layer);
  s_banner_layer = layer_create(GRect(0, 58, 200, 90));
  layer_set_update_proc(s_banner_layer, prv_banner_update);
  layer_set_hidden(s_banner_layer, s_banner_alert == 0);
  layer_add_child(root, s_banner_layer);
  s_node_pop = layer_create(GRect(0, 0, 200, 206));
  layer_set_update_proc(s_node_pop, prv_node_pop_update);
  layer_set_hidden(s_node_pop, s_node_reached[0] == 0);
  layer_add_child(root, s_node_pop);
  prv_build_page();
}

static void prv_workout_appear(Window *win) { prv_build_page(); }
static void prv_workout_disappear(Window *win) { prv_compass_stop(); }

static void prv_workout_unload(Window *win) {
  for (int i = 0; i < s_cell_count; i++) layer_destroy(s_cell_layers[i]);
  s_cell_count = 0;
  layer_destroy(s_cells_root);   s_cells_root = NULL;
  layer_destroy(s_status_layer); s_status_layer = NULL;
  layer_destroy(s_banner_layer); s_banner_layer = NULL;
  layer_destroy(s_node_pop);     s_node_pop = NULL;
}

// === Init / Deinit ===

static void prv_init(void) {
  s_icon_font_14 = fonts_load_custom_font(resource_get_handle(RESOURCE_ID_FONT_ICONS_14));
  {
    uint8_t th[4];
    if (persist_read_data(PERSIST_KEY_THEME, th, sizeof(th)) == (int)sizeof(th)) {
      s_col_lime = GColorFromRGB(th[0], th[1], th[2]);
      if (th[3] < NUM_FAMILIES) s_num_family = th[3];
    }
  }
  prv_num_fonts_load();
  {
    uint8_t buf[3 + MAX_PAGES * (1 + CELLS) + 3];   // + extras: max. heart rate, target pace
    int len = persist_get_size(PERSIST_KEY_SCREENS);
    if (len > 0 && len <= (int)sizeof(buf)) {
      persist_read_data(PERSIST_KEY_SCREENS, buf, len);
      prv_screens_from_bytes(buf, len);
    }
  }
  prv_apply_theme();
  int iv;
  iv = persist_read_int(PERSIST_KEY_MAP_ZOOM);
  if (iv >= 1 && iv <= MAP_ZOOMS) s_map_zoom = iv - 1;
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
  s_look_light = persist_read_int(PERSIST_KEY_LOOK) == 1;

  s_select_win = window_create();
  window_set_background_color(s_select_win, C_BG);
  window_set_click_config_provider(s_select_win, prv_sel_click_config);
  window_set_window_handlers(s_select_win, (WindowHandlers){
    .load   = prv_select_load,
    .appear = prv_select_appear,
    .unload = prv_select_unload,
  });

  s_route_win = window_create();
  window_set_background_color(s_route_win, C_BG);
  window_set_window_handlers(s_route_win, (WindowHandlers){
    .load   = prv_route_load,
    .unload = prv_route_unload,
  });

  s_opt_win = window_create();
  window_set_background_color(s_opt_win, C_BG);
  window_set_window_handlers(s_opt_win, (WindowHandlers){
    .load   = prv_opt_load,
    .unload = prv_opt_unload,
  });

  s_rdet_win = window_create();
  window_set_background_color(s_rdet_win, C_BG);
  window_set_click_config_provider(s_rdet_win, prv_rdet_click_config);
  window_set_window_handlers(s_rdet_win, (WindowHandlers){
    .load   = prv_rdet_load,
    .unload = prv_rdet_unload,
  });

  s_workout_win = window_create();
  window_set_background_color(s_workout_win, C_BG);
  window_set_click_config_provider(s_workout_win, prv_wk_click_config);
  window_set_window_handlers(s_workout_win, (WindowHandlers){
    .load      = prv_workout_load,
    .appear    = prv_workout_appear,
    .disappear = prv_workout_disappear,
    .unload    = prv_workout_unload,
  });

  app_message_open(2048, 512);   // inbox: status answer with screens and the route list
  app_message_register_inbox_received(prv_inbox_received);
  app_message_register_outbox_sent(prv_outbox_sent);
  app_message_register_outbox_failed(prv_outbox_failed);

  window_stack_push(s_select_win, false);

  // Opened again during a ride (e.g. quick launch): straight back to the ride screen
  // that was shown last. The phone's answer to CMD_STATUS corrects time and state.
  int pg = persist_read_int(PERSIST_KEY_PAGE);
  if (pg >= 0 && pg < s_page_n) s_page = pg;
  int ride = persist_read_int(PERSIST_KEY_RIDE);
  if (ride >= 1 && ride <= 3) {
    s_sport = ride - 1;
    bool paused = persist_read_int(PERSIST_KEY_RIDE_PAUSED) == 1;
    uint32_t el = (uint32_t)persist_read_int(PERSIST_KEY_RIDE_ELAPSED);
    time_t at = (time_t)persist_read_int(PERSIST_KEY_RIDE_SAVED_AT);
    if (!paused && at > 0 && time(NULL) > at) el += (uint32_t)(time(NULL) - at);
    s_elapsed_offset = el;
    s_seg_start = time(NULL);
    s_state = paused ? STATE_PAUSED : STATE_ACTIVE;
    window_stack_push(s_workout_win, false);
    if (s_state == STATE_ACTIVE) start_timer();
  }

  // Ask the phone whether a workout is already in progress (e.g. left running
  // in the background). If so, prv_inbox_received() will switch to the
  // workout window with the restored state once the response arrives.
  prv_send_cmd(CMD_STATUS);
  app_timer_register(STATUS_RETRY_MS, prv_status_retry, NULL);
}

static void prv_deinit(void) {
  if (s_state == STATE_ACTIVE || s_state == STATE_PAUSED) {
    persist_write_int(PERSIST_KEY_RIDE_PAUSED, s_state == STATE_PAUSED ? 1 : 0);
    persist_write_int(PERSIST_KEY_RIDE_ELAPSED, (int)get_elapsed());
    persist_write_int(PERSIST_KEY_RIDE_SAVED_AT, (int)time(NULL));
  }
  stop_timer();
  if (s_upload_done_timer) { app_timer_cancel(s_upload_done_timer); s_upload_done_timer = NULL; }
  window_destroy(s_select_win);
  window_destroy(s_route_win);
  window_destroy(s_rdet_win);
  window_destroy(s_opt_win);
  window_destroy(s_workout_win);
  prv_compass_stop();
  fonts_unload_custom_font(s_icon_font_14);
  prv_num_fonts_unload();
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
