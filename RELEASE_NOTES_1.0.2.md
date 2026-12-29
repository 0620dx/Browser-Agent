# Browser Agent Core 1.0.2

## Replay fixes
- Replay now launches the persistent browser automatically when no browser page is open.
- Login detection checks visible password/OTP/captcha controls instead of hidden inputs in the DOM.
- Locator resolution prefers semantic role/name, placeholder, name, tag+text, visible text, then recorded CSS selector.
- Nested text matches prefer the smallest visible matching element; stacked dialog Close targets prefer the topmost visible control.
- Failure messages include the current URL and attempted locator strategies.

## Validation
- JavaScript syntax checks and the included Node test suite were run in the build environment.
- Playwright is not installed in this build environment, so real Chrome/site end-to-end replay has NOT been verified here.
