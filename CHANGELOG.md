# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-23

### Added
- **Background Service Worker** (`background.js`): MV3 service worker implementing a tab state machine
  - Session storage for ephemeral runtime locks (`isRunning`, `mainTabId`, `activeChildTabId`, `isChildProcessing`)
  - Persistent storage for settings and metrics (`speedProfile`, `clickCount`, `dailyCount`, `dailyCap`, `appliedJobIds`, `manualQueue`)
  - Tab locking: only one main tab allowed to scan/scroll/click at a time
  - Child tab management: maximum one child tab, immediate focus restoration to main tab
  - 12-second watchdog timer for child tabs; on timeout saves URL to manual queue and closes child tab
  - Tab cleanup on `onRemoved`: stops automation if main tab closes, resumes main if child tab closes

- **Dual-Mode Content Script** (`content.js`):
  - Strict timer management with `runId` and `activeTimers` Set for race-condition-free cancellation
  - Three roles: `main` (list scanning), `child` (detail page handling), `idle` (other Naukri tabs)
  - Persistent deduplication via `appliedJobIds` (capped at 2000) stored in background
  - Dual-button support: "Share Interest" (`button.share-interest`, text "share interest") AND native "Apply" (text "apply", "apply now")
  - Explicit exclusions: "apply on company site", "applied", "interest shared", disabled elements
  - "Apply on company site" detection → queues URL to `manualQueue` for manual handling
  - Child mode: `MutationObserver` watches for confirmation states (Applied, Interest Shared), chatbots, external redirects
  - Daily cap checking (default 50/day) with auto-stop
  - Human-like breaks: 25-60 seconds every 12-15 actions
  - Infinite scroll lazy loading with consecutive-miss auto-stop (5 attempts)

- **Popup UI Enhancements** (`popup.html`, `popup.js`):
  - Sub-stats row: "Today: X / 50" and "Queued: Y"
  - Status badge variants: Active (green), Paused/Amber, Cap Reached (red), Off-page (muted)
  - Live speed updates: clicking speed buttons immediately saves to storage AND sends to background for mid-run propagation
  - Real-time UI sync via `chrome.storage.onChanged` listener
  - Preserved: dark glassmorphism design, manual counter, Reset count, Start/Stop controls, three speed profiles

### Changed
- `manifest.json`: Version bumped to 2.0.0, added `tabs` permission, registered `background.js` as service worker
- `content.js`: Complete rewrite with runId/activeTimers, dual-mode execution, persistent deduplication
- `popup.html`: Added accent-amber color, badge status variants, sub-stats row
- `popup.js`: Rewritten for background communication, storage change listeners, real-time updates

### Fixed
- **Tab explosion bug**: Background service worker now limits to exactly one child tab, closes extras immediately
- **Browser freeze bug**: Watchdog timer (12s) prevents hung child tabs from blocking main tab
- **Race conditions**: `runId` + `activeTimers` ensures `Stop` immediately cancels all pending timers
- **Cross-tab contamination**: `getRole` message ensures only the designated main tab runs automation

### Security
- No new permissions beyond `tabs` (required for tab management)
- All storage operations use Chrome's secure storage APIs
- No external network requests

## [1.1.0] - Previous Version

### Added
- Initial release with basic "Share Interest" auto-clicking
- Human-like click simulation with randomized offsets and press duration
- Three speed profiles: Fast (400-800ms), Medium (800-1500ms), Safe (1500-3000ms)
- Dark theme popup with live counter and Start/Stop/Reset controls
- Infinite scroll lazy loading
- Consecutive-miss auto-stop (5 attempts)