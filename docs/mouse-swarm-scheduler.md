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
