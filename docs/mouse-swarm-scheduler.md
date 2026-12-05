# Mouse swarm scheduler: cloud prototype

This internal module is not the live Harness execution entry point. It uses a
trusted adapter; tasks and model-provided text cannot declare isolated targets,
grant permissions, or execute native actions. The existing plugin is unchanged.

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

Remaining: connect the active Harness Agent and an approved real execution
adapter, validate actual resource isolation, and run native desktop tests.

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

## 0.3.3 branch status

Version 0.3.3 on the test branch is a development snapshot, not an npm or
GitHub Release. The distributed plugin's normal desktop path does not select
the swarm scheduler yet. Branch CI adds regression checks on macOS
and Windows. Linux was tested separately in the cloud. These checks do not
replace native desktop and live model acceptance.
