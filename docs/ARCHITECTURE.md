# Browser Agent 1.0 evidence architecture

## Product boundary

The local application is an evidence collector, API tester and deterministic browser action executor. It intentionally does not ship a model provider or model key. The provider-neutral model contract lives in `prompts/MODEL_TASK.md` and `schemas/` and is copied into every exported handoff ZIP.

## Evidence pipeline

1. **Browser session** — Playwright persistent context, manual login, isolated profile.
2. **Dynamic network evidence** — request/response events, headers with secrets redacted, request payload, response payload/schema, resource type, timing and CDP initiator metadata when Chromium exposes it.
3. **Page evidence** — bounded DOM/HTML, title, URL, visible text, links, scripts/stylesheets and interactive element inventory. Screenshots are captured around recorded actions.
4. **Static asset evidence** — same-origin HTML, external JS and CSS are saved. The asset index contains endpoint string candidates and symbol/function-name candidates. This is heuristic extraction, not a full JavaScript AST call graph.
5. **Behavior trace** — each action has target selector and element attributes, timestamp, page URL, before/after snapshot references, screenshot references and nearby API IDs. Temporal proximity is explicitly marked as a candidate association.
6. **API test** — the original request is sent independently through the current Playwright browser context, reusing in-memory browser credentials. Mutating methods require a confirmation flag.
7. **Workflow replay** — the saved browser actions are executed through Playwright locators. It is deliberately not replaced with direct API calls. The runner stops at the first failure and reports step evidence.
8. **Model handoff** — all evidence is assembled into a ZIP with a manifest, task prompt and output schemas. The model must return the two JSON output documents and cite evidence paths/IDs.

## Why not send all page source directly to the model?

The collector saves bounded page HTML and same-origin JS/CSS assets to disk. The handoff package is the model input. This avoids a model context window being flooded with repeated bundle text and preserves source references. The model prompt requires evidence citations and explicit unknowns. The current static endpoint extraction is heuristic and should be treated as candidate generation only.

## Replay semantics

Recorded actions are the workflow's primary sequence. API calls and DOM changes are validation evidence. A click must be replayed as a browser click; a form fill as a browser fill. A recorded navigation event is a consequence and is not replayed as an independent action. Model-generated proposals may include assertions and extracts, and the replay runner supports these action names when present in a workflow record. Model output is advisory and should be reviewed before any write-capable flow is replayed.
