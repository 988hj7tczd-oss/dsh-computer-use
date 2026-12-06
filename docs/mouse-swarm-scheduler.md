# Mouse swarm scheduler: cloud prototype

This internal module is not the live Harness execution entry point. It uses a
trusted adapter; tasks and model-provided text cannot declare isolated targets,
grant permissions, or execute native actions directly. An opt-in desktop button check is described below.

- Leases up to a configurable ceiling (default 4) only when independent tasks
  are ready. Idle slots immediately take new eligible work. Cursor session
  identifiers are unique per lease, even when slot numbers are reused.
- The trusted adapter may certify a complete set of effects within a window.
  Overlap serializes. Unknown effects serialize within their window. Focus
  reserves the desktop. Newly discovered work can extend a queued submit barrier.
- Cancellation invalidates the active lease immediately but keeps its locks
  until the task settles. Snapshot authorizations are scoped, short-lived and
  single-use. The adapter must revalidate before any delayed side effect.
- Tests cover same-window simulated form and drawing interactions, late task
  admission, shared effects, focus, cancellation and stale observations.

Remaining: certify resource isolation before allowing real desktop concurrency, verify a real model route and run native desktop tests.

## Local Harness smoke test

On Linux with the pinned Harness CLI installed, run:
`node tests/fixtures/run-harness-swarm.mjs /absolute/path/to/dsh`.

The harness creates a fresh profile, binds the mocked streaming provider to
loopback, and registers a test-only tool via the actual Harness tool registry.
It verifies Agent model-route metadata and caller-signal plumbing without real
credentials. The prompt-to-tool response is scripted and results are applied
to an isolated in-memory form, not an OS desktop. The fixture is not packaged.

### Chromium fixture

For the optional browser variant, use a temporary npm project containing
`playwright-core@1.65.2` and `@sparticuz/chromium@158.0.0`, then pass its
absolute directory as the CLI's second argument. The runner checks actual
DOM field values and one form submission event, as well as rendered canvas
strokes from three overlapping synthetic browser pointers. The page is
offline and no external application or real account is touched. DOM values
and browser-generated pointer events are **not** native desktop input.

The button smoke case is distinct from the synthetic pointer overlap test:
through Harness, the fixture resolves a named browser button, reads the visible
counter at 0, clicks once with Chromium input, then reads 1. The runner
requires one trusted browser click on the intended button, zero clicks on the
neighboring control, no form writes and no submission. This is an offline
browser test using the scripted provider, not a native driver or live model
test.

## 0.3.3 branch status

Version 0.3.3 on the test branch is a development snapshot, not an npm or
GitHub Release. The default desktop path is unchanged; the optional button-check path can
register the scheduler but does not enable native concurrency. Branch CI adds regression checks on macOS
and Windows. Linux was tested separately in the cloud. These checks do not
replace native desktop and live model acceptance.

## Opt-in installed-plugin button check

The default installed plugin remains unchanged in behavior. In a disposable
interactive test environment, configure these fields on the plugin entry
(the example names are placeholders and must match the actual app/controls):

```yaml
allowedApps: ["Test App"]
swarmApp: "Test App"
swarmWindowTitle: "Counter Fixture"
swarmButtons: ["Record one click"]
```

This opts in to `computer_swarm` for a single exact window and
administrator-configured buttons. Each invocation requires one-time approval.
The current driver adapter only offers background, accessibility-token
button actions. It requires exact, unambiguous names, an expected starting
value, and a fresh matching readback; no typing, submit, pointer-coordinate
fallback, or automatic action retry. Native operations are serialized until
the receiving application proves isolated effects. Cancellation prevents the
next dispatch, but cannot undo a click already dispatched to the OS.

Cloud package test: `node tests/fixtures/run-installed-browser-check.mjs
/path/to/installed/index.js /path/to/browser-dependencies` from a source
checkout. It exercises the packaged plugin entry and actual browser input
through a substitute driver. It does not verify the Cua Driver implementation.

### Release gates still outstanding

1. On a matching interactive macOS and Windows 11 x64 test session, run
   the configured button check with the real driver. Require one intended
   click, 0 → 1 state readback, no unrelated clicks and no foreground change.
2. In an authorized Harness session, verify a real DeepSeek model requests
   the right checks from a natural-language instruction. A scripted model
   or direct tool invocation is not evidence for model planning.
3. Before promoting dynamic native swarm execution, use an instrumented
   form and canvas to prove independent resource overlap and dependent
   ordering, no duplicate submission, safe cancellation and correct drag
   behavior. Linux browser success does not substitute for these gates.
