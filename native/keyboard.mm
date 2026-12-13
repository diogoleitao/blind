// What Electron can't do with the keyboard:
// - Tell the physical layout of the keyboard last typed on, ANSI, ISO or JIS, which decides which physical key is left
//   of 1. Electron's key events name the key's position, but an ISO keyboard's key next to left Shift reports the same
//   position as an ANSI keyboard's key left of 1.
// - See Cmd and the key left of 1 when macOS's "Move focus to next window" shortcut uses them. Chromium reads the
//   system's shortcuts when the app starts and keeps their keys from the page, so Electron's before-input-event never
//   sees them. A local event monitor sees Blind's key events before AppKit and Chromium do.

#import <AppKit/AppKit.h>
#include <Carbon/Carbon.h>
#include <napi.h>

static bool onIsoKeyboard() {
  return KBGetLayoutType(LMGetKbdType()) == kKeyboardISO;
}

// "ansi", "iso" or "jis", from the type of the keyboard macOS last had a key event from.
static Napi::Value KeyboardType(const Napi::CallbackInfo& info) {
  switch (KBGetLayoutType(LMGetKbdType())) {
    case kKeyboardISO:
      return Napi::String::New(info.Env(), "iso");
    case kKeyboardJIS:
      return Napi::String::New(info.Env(), "jis");
    default:
      return Napi::String::New(info.Env(), "ansi");
  }
}

static Napi::ThreadSafeFunction sessionCycleKeyListener;
static id sessionCycleKeyMonitor;

// Calls the listener with whether Shift was held for each press of Cmd and the key left of 1, without Ctrl or Option,
// in any of Blind's windows, and keeps the press from AppKit and the page. A later call replaces the listener.
static Napi::Value WatchSessionCycleKey(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (!info[0].IsFunction()) {
    Napi::TypeError::New(env, "watchSessionCycleKey(listener) takes a function").ThrowAsJavaScriptException();
    return env.Undefined();
  }
  if (sessionCycleKeyMonitor) {
    [NSEvent removeMonitor:sessionCycleKeyMonitor];
    sessionCycleKeyListener.Release();
  }
  sessionCycleKeyListener = Napi::ThreadSafeFunction::New(env, info[0].As<Napi::Function>(), "sessionCycleKey", 0, 1);
  // The watch alone mustn't keep the app running.
  sessionCycleKeyListener.Unref(env);
  sessionCycleKeyMonitor = [NSEvent
      addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                   handler:^NSEvent*(NSEvent* event) {
                                     NSEventModifierFlags flags =
                                         event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
                                     bool cmdAlone = (flags & NSEventModifierFlagCommand) &&
                                                     !(flags & (NSEventModifierFlagControl | NSEventModifierFlagOption));
                                     unsigned short leftOfOne = onIsoKeyboard()
                                                                    ? static_cast<unsigned short>(kVK_ISO_Section)
                                                                    : static_cast<unsigned short>(kVK_ANSI_Grave);
                                     if (!cmdAlone || event.keyCode != leftOfOne) return event;
                                     bool backwards = flags & NSEventModifierFlagShift;
                                     sessionCycleKeyListener.NonBlockingCall(
                                         [backwards](Napi::Env env, Napi::Function listener) {
                                           listener.Call({Napi::Boolean::New(env, backwards)});
                                         });
                                     return nil;
                                   }];
  return env.Undefined();
}

static Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("keyboardType", Napi::Function::New(env, KeyboardType));
  exports.Set("watchSessionCycleKey", Napi::Function::New(env, WatchSessionCycleKey));
  return exports;
}

NODE_API_MODULE(keyboard, Init)
