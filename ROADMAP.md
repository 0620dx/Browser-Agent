# Product contract and known boundaries

1.0.0 is the evidence-capture and model-handoff release, not an autonomous LLM agent. It provides the stable browser evidence contract and an actual UI replay engine. A future model integration must consume the exact handoff schema rather than inventing a new data shape.

The model's output is advisory. The runtime must validate JSON against the supplied schemas, require human review before importing workflow proposals, and preserve evidence references. A proposal must never execute automatically just because a model generated it.

Known limitations: same-origin asset collection only; static JS endpoint extraction is heuristic; no full JS AST call graph; screenshots are captured around actions rather than guaranteed atomic pre-event frames; time-window API links are candidates; workflow replay uses recorded selectors plus role/name/placeholder fallbacks and stops on first error. These limitations are explicit in the model prompt and output evidence.
