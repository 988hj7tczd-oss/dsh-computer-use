# Computer Use 0.3.3-swarm.1 | Experimental prerelease

This snapshot is for testing, not a stable release. It does not contain
native multi-pointer concurrency, and the opt-in native button check is not
equivalent to the automated swarm prototype used by the browser tests.

## What is included

- The installed plugin can register the opt-in `computer_swarm` tool for a
  configured application, exact window, and explicit list of button labels.
  Each batch requires one-time approval. The current native path is serialized
  and does not include coordinate fallback, text entry, or automatic retries.
- A standalone offline acceptance page for click/readback, form counters,
  dragging, and cancellation evidence is in `tests/fixtures/native-acceptance.html`.
- See [configuration and test boundaries](mouse-swarm-scheduler.md).

## Evidence

- The candidate passed 60 regression tests. In cloud testing, the packaged
  entry executed a real Chromium click via an isolated browser-driver bridge
  with the two supported Harness dependency sets (0.2.2-rc.5 and 0.2.3-alpha.3).
  Ten Harness integration cases used a scripted provider. This is not a
  real-model or a native desktop test.
- On an Apple Silicon Mac, Cua Driver 0.28.2 passed 5 out of 5 isolated
  native single-click readbacks (counter 0 → 1, unrelated control unchanged,
  foreground application unchanged). That was a direct driver test, not
  the installed plugin or live-model end-to-end path.
- Windows 10/11 interactive desktop checks, real DeepSeek task planning,
  and proof of native parallel input are not yet complete.

此版本仅供测试。macOS 原生单击回读已通过，不代表正式插件端到端通过。
Windows 原生桌面、真实 DeepSeek 调度和原生多鼠标并行均未验收。
本次不合并主分支、不发布 npm。
