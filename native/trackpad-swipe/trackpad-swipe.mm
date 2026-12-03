/**
 * Two-finger back and forward on a Mac trackpad, the way Safari has it.
 *
 * Electron does not pass the trackpad's history swipe through: its `swipe`
 * event is the old three-finger gesture, and the scroll phases a renderer
 * sees say nothing about when the fingers left the pad. So this module asks
 * AppKit itself. It watches the window's scroll events, and when a gesture
 * starts out horizontal it says so to the app, which answers whether the
 * place under the fingers may go back or forward (a table that scrolls
 * sideways, say, may not). If it may, the gesture is handed to
 * `-[NSEvent trackSwipeEventWithOptions:...]`, the system's own swipe
 * tracker: its physics decide how far the swipe has gone, whether it
 * completes, and when, and it obeys System Settings > Trackpad > Swipe
 * between pages. The app only draws the amount it reports and moves along
 * the trail when the swipe ends.
 *
 * Every scroll event passes through one comparison here; only the start of a
 * horizontal gesture crosses into JavaScript. Built as a plain N-API bundle
 * (`scripts/build-native.mjs`), so it needs no Electron headers and loads in
 * any Electron that speaks N-API 8.
 */

#define NAPI_VERSION 8
#import <AppKit/AppKit.h>
#include <node_api.h>
#include <cmath>

namespace {

enum class State { Idle, Deciding, Awaiting, Tracking, Ignored };

struct Message {
  int kind;      // 0: a horizontal gesture began, 1: the tracker reported
  double a, b, c, d;
};

napi_threadsafe_function sink = nullptr;
id monitor = nil;
__weak NSWindow *target = nil;

State state = State::Idle;
CGFloat sumX = 0;
CGFloat sumY = 0;
/** The gesture being asked about, so a late answer to an earlier one is dropped. */
int serial = 0;
/** The answer for `serial`: -1 none yet, 0 no, 1 yes. */
int answer = -1;
bool allowBack = false;
bool allowForward = false;
/**
 * Bumped by every gesture that begins, so a tracker still settling from the
 * last swipe neither ends the new gesture nor speaks for it.
 */
int generation = 0;

/** Movement before the axis is decided, in points, so a tap of the fingers decides nothing. */
constexpr CGFloat kDecideAfter = 6;

void post(int kind, double a, double b, double c, double d) {
  if (sink == nullptr) return;
  auto *message = new Message{kind, a, b, c, d};
  if (napi_call_threadsafe_function(sink, message, napi_tsfn_nonblocking) != napi_ok) delete message;
}

void callJs(napi_env env, napi_value callback, void *, void *data) {
  auto *message = static_cast<Message *>(data);
  if (env != nullptr && callback != nullptr) {
    napi_value args[5];
    napi_create_int32(env, message->kind, &args[0]);
    napi_create_double(env, message->a, &args[1]);
    napi_create_double(env, message->b, &args[2]);
    napi_create_double(env, message->c, &args[3]);
    napi_create_double(env, message->d, &args[4]);
    napi_value undefined;
    napi_get_undefined(env, &undefined);
    napi_call_function(env, undefined, callback, 5, args, nullptr);
  }
  delete message;
}

/** Where the event is, in the content's own top-left coordinates. */
NSPoint contentPoint(NSEvent *event) {
  NSView *content = event.window.contentView;
  NSPoint point = [content convertPoint:event.locationInWindow fromView:nil];
  if (!content.isFlipped) point.y = content.bounds.size.height - point.y;
  return point;
}

void track(NSEvent *event) {
  state = State::Tracking;
  // Positive amounts are a swipe to the right, which is back. A way with
  // nothing on the trail is held at zero, so the swipe resists rather than
  // going toward nothing; which way the fingers go is the tracker's to read,
  // natural scrolling and all. Locked, so a swipe that set out back does
  // not turn into forward on the way.
  const CGFloat least = allowForward ? -1 : 0;
  const CGFloat most = allowBack ? 1 : 0;
  const int mine = generation;
  // After the fingers lift, AppKit reports the settling animation with no
  // phase at all; those reports carry the lift's own phase, so the app knows
  // they are the swipe finishing (or springing back), and hears `complete`.
  __block NSEventPhase lifted = NSEventPhaseBegan;
  [event trackSwipeEventWithOptions:NSEventSwipeTrackingLockDirection | NSEventSwipeTrackingClampGestureAmount
           dampenAmountThresholdMin:least
                                max:most
                       usingHandler:^(CGFloat amount, NSEventPhase phase, BOOL complete, BOOL *) {
                         if (phase != NSEventPhaseNone) lifted = phase;
                         post(1, static_cast<double>(lifted), amount, complete ? 1 : 0, mine);
                         if (complete && mine == generation && state == State::Tracking) state = State::Idle;
                       }];
}

NSEvent *onScroll(NSEvent *event) {
  if (target == nil || event.window != target) return event;
  const NSEventPhase phase = event.phase;
  if (phase == NSEventPhaseMayBegin) return event;
  if (phase == NSEventPhaseBegan) {
    // Fingers down again start afresh, even if the last swipe never said it
    // had settled: a tracker that went quiet must not leave every later
    // gesture to the page.
    generation += 1;
    state = State::Deciding;
    sumX = 0;
    sumY = 0;
  }
  // Momentum, a mouse wheel, or a gesture already decided: the page's.
  if (event.momentumPhase != NSEventPhaseNone || !event.hasPreciseScrollingDeltas) return event;
  if (phase & (NSEventPhaseEnded | NSEventPhaseCancelled)) {
    if (state != State::Tracking) state = State::Idle;
    return event;
  }

  if (state == State::Deciding) {
    sumX += event.scrollingDeltaX;
    sumY += event.scrollingDeltaY;
    if (std::fabs(sumX) + std::fabs(sumY) < kDecideAfter) return event;
    if (std::fabs(sumX) <= std::fabs(sumY) || ![NSEvent isSwipeTrackingFromScrollEventsEnabled]) {
      state = State::Ignored;
      return event;
    }
    state = State::Awaiting;
    answer = -1;
    serial += 1;
    const NSPoint point = contentPoint(event);
    post(0, serial, point.x, point.y, 0);
    return event;
  }

  // The tracker takes over only from a moving event, as AppKit requires.
  if (state == State::Awaiting && answer != -1 && (phase & (NSEventPhaseBegan | NSEventPhaseChanged))) {
    if (answer == 1) {
      track(event);
      return nil;
    }
    state = State::Ignored;
  }
  return event;
}

napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 2) {
    napi_throw_type_error(env, nullptr, "start(windowHandle, callback)");
    return nullptr;
  }
  void *data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, argv[0], &data, &length) != napi_ok || length < sizeof(void *)) {
    napi_throw_type_error(env, nullptr, "The window handle must be a Buffer holding an NSView pointer.");
    return nullptr;
  }
  NSView *view = (__bridge NSView *)(*static_cast<void **>(data));
  target = view.window;

  if (sink == nullptr) {
    napi_value name;
    napi_create_string_utf8(env, "noto-trackpad-swipe", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, argv[1], nullptr, name, 0, 1, nullptr, nullptr, nullptr, callJs, &sink) != napi_ok) {
      napi_throw_error(env, nullptr, "Could not create the swipe callback.");
      return nullptr;
    }
    // Waiting on swipes must not keep the app from quitting.
    napi_unref_threadsafe_function(env, sink);
  }
  if (monitor == nil) {
    monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel handler:^NSEvent *(NSEvent *event) {
      return onScroll(event);
    }];
  }
  return nullptr;
}

/** The app's answer for one gesture: whether it may swipe, and which ways the trail goes. */
napi_value Answer(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int32_t asked = 0;
  bool back = false;
  bool forward = false;
  if (argc < 3 || napi_get_value_int32(env, argv[0], &asked) != napi_ok
      || napi_get_value_bool(env, argv[1], &back) != napi_ok
      || napi_get_value_bool(env, argv[2], &forward) != napi_ok) {
    napi_throw_type_error(env, nullptr, "answer(serial, back, forward)");
    return nullptr;
  }
  if (asked != serial || state != State::Awaiting) return nullptr;
  allowBack = back;
  allowForward = forward;
  answer = back || forward ? 1 : 0;
  return nullptr;
}

napi_value Stop(napi_env env, napi_callback_info) {
  if (monitor != nil) {
    [NSEvent removeMonitor:monitor];
    monitor = nil;
  }
  target = nil;
  state = State::Idle;
  // The callback belongs to the window that went; a new window brings its own.
  if (sink != nullptr) {
    napi_release_threadsafe_function(sink, napi_tsfn_abort);
    sink = nullptr;
  }
  return nullptr;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"start", nullptr, Start, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"answer", nullptr, Answer, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"stop", nullptr, Stop, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 3, properties);
  return exports;
}

}  // namespace

NAPI_MODULE(trackpad_swipe, Init)
