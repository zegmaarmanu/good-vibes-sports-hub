// Look detector for running: look.h (MIT, John Metsn) wants a calm arm, which a runner never has. Here the
// steps are averaged out first (LOOK_RUN_N samples at 10 Hz, half a second, longer than one step), and the same poses are read from what is left.
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#ifndef LOOK_RUN_N
#define LOOK_RUN_N 5
#endif
static struct { int16_t v[LOOK_RUN_N][3]; int32_t sum[3]; uint8_t i, n, out, held, since; bool armed; } s_lr;
static void look_run_reset(void) { s_lr = (__typeof__(s_lr)){ .since = 99 }; }
/** One sample in milli-g, 10 a second. True once when the arm comes from its running pose to the reading pose. */
static bool look_run_feed(int x, int y, int z) {
  int16_t in[3] = { (int16_t)x, (int16_t)y, (int16_t)z };
  for (int k = 0; k < 3; k++) { s_lr.sum[k] += in[k] - s_lr.v[s_lr.i][k]; s_lr.v[s_lr.i][k] = in[k]; }
  s_lr.i = (s_lr.i + 1) % LOOK_RUN_N;
  if (s_lr.n < LOOK_RUN_N) { s_lr.n++; return false; }
  int ax = s_lr.sum[0] / LOOK_RUN_N, ay = s_lr.sum[1] / LOOK_RUN_N, az = s_lr.sum[2] / LOOK_RUN_N;
  bool away = ay > 300 || abs(ax) > 700;
  s_lr.out = away ? (s_lr.out < 99 ? s_lr.out + 1 : 99) : 0;
  s_lr.since = away ? 0 : (s_lr.since < 99 ? s_lr.since + 1 : 99);
  if (s_lr.out >= 5) s_lr.armed = true;
  bool read = ay < 150 && abs(ax) < 550 && az < -400;
  s_lr.held = read ? s_lr.held + (s_lr.held < 99) : 0;
  if (s_lr.held >= 2 && s_lr.armed) { s_lr.armed = false; return s_lr.since <= 20; }
  return false;
}
