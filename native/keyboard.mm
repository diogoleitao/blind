// What Electron can't tell: the physical layout of the keyboard last typed on, ANSI, ISO or JIS, which decides which
// physical key is left of 1. Electron's key events name the key's position, but an ISO keyboard's key next to left
// Shift reports the same position as an ANSI keyboard's key left of 1.

#include <Carbon/Carbon.h>
#include <napi.h>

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

static Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("keyboardType", Napi::Function::New(env, KeyboardType));
  return exports;
}

NODE_API_MODULE(keyboard, Init)
