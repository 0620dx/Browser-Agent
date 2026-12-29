# Browser Agent Core 1.0.1

## Workflow replay fixes

- `navigate` is now treated as a navigation assertion/synchronization step. It waits for the URL produced by the preceding UI click and does not issue a second direct navigation.
- `navigation` trace events are recorded as observations and do not attempt DOM lookup.
- Imported model steps retain `expectedOutcome`, `apiEvidence`, `evidence`, and `sensitive` metadata at the step level as well as in `detail`.
- Locator resolution now prefers accessible role/name and placeholder/name before brittle CSS selectors, then falls back to exact visible text. Every locator must match exactly one visible element.
- Clicks scroll the target into view. Step reports include the locator strategy, resulting URL/title, and expected-text validation warnings.
- If the start URL redirects to a login/challenge page, replay waits up to five minutes for a human to complete login in the visible browser. No CAPTCHA solving or authentication bypass is attempted.
- The replay report records manual-login handling and final URL.

## Verification performed

- `npm run check`: passed (Node.js syntax checks for server, engine, store, security).
- `npm test`: passed (3/3 existing security tests).
- ZIP integrity: verified after packaging.

## Not claimed

A real end-to-end run against the user's authenticated website was not possible in this build environment. Browser launch, live login handoff, and the 10-step target-site replay still require execution on the user's Windows machine. Do not treat the package-level checks as proof of live-site success.
