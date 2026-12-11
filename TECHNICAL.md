# beeptui - technical orientation

Read this first.
It is a map, not a spec.
Product scope: `docs/PRD.md` (outranks `AGENTS.md`).
Rules and invariants: `AGENTS.md` (`CLAUDE.md` is a pointer to it).
Gotchas: `LEARNINGS.md`.
Current status: `docs/STATUS.md`.

## 1. What it is

A terminal client for Beeper.
It reads, watches (live), and replies across chat networks, talking to the Beeper Desktop API
(local) or a remote Server Client endpoint (OAuth).
Beeper is the source of truth; this app is only a client.

| Item           | Value                                                                            |
| -------------- | -------------------------------------------------------------------------------- |
| Language       | TypeScript, strict (see `tsconfig.base.json`)                                    |
| Runtime        | Bun `>=1.3.14` (`.bun-version`; package manager, runtime, test runner, compiler) |
| UI             | OpenTUI (`@opentui/core` + `@opentui/react` 0.4.5, exact-pinned), React 19       |
| Beeper SDK     | `@beeper/desktop-api` 5.0.0, wrapped by `apps/cli/src/beeper/client.ts`          |
| Local store    | `bun:sqlite` (UI state only)                                                     |
| Image decoding | `pngjs`, `jpeg-js` (the one recorded dependency exception)                       |
| Version        | `apps/cli/package.json` `version` (also what `--version` prints)                 |

### Commands (run from repo root)

| Command                                      | What                                                 |
| -------------------------------------------- | ---------------------------------------------------- |
| `bun install`                                | deps, and `lefthook install` via `prepare`           |
| `bun run dev`                                | launch the TUI (`bun run src/cli/index.ts`)          |
| `bun run dev -- --demo [scenario]`           | TUI on synthetic data, no auth                       |
| `bun run build`                              | `bun build ... --compile` to `apps/cli/dist/beeptui` |
| `bun test`                                   | all tests (root `test` script)                       |
| `bun run typecheck`                          | `tsc --noEmit` in every workspace                    |
| `bun run lint`                               | `eslint .` plus the www lint                         |
| `bun run format` / `bun run format:check`    | prettier write / check                               |
| `bun run verify`                             | typecheck + lint + format:check + test (the gate)    |
| `bun run src/tui/profile.ts` (in `apps/cli`) | render-loop profiler, needs a real TTY               |

## 2. Repo layout

```
apps/cli/     the app (@beeptui/cli); everything below section 2 is about this
apps/www/     marketing site: Next.js 16 static export. Not covered here.
docs/         PRD, STATUS, DECISIONS, JOURNAL, ROADMAP, RUNBOOK, PERF, STANDARDS, plans/, releases/
.github/      workflows/ci.yml (verify on a matrix, build www, gitleaks), release.yml
AGENTS.md  CLAUDE.md  LEARNINGS.md  DEVIATIONS.md  CONTRIBUTING.md
lefthook.yml  commitlint.config.js  eslint.config.js  .prettierrc.json  tsconfig.base.json
```

Path alias: `@/*` maps to `apps/cli/src/*`.
Imports use explicit `.ts`/`.tsx` extensions (`import { x } from '@/state/reducer.ts'`).
JSX: `react-jsx` with `jsxImportSource: "@opentui/react"`.

### `apps/cli/src` map

| Path                                                                                                                           | Role                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `cli/index.ts`                                                                                                                 | entry (`bin`); arg parsing, subcommands, `USAGE` text                                |
| `cli/status.ts`, `cli/doctor.ts`                                                                                               | `status` and `doctor` output; `classifyEndpoint`, `runDoctor`                        |
| `cli/login-preflight.ts`                                                                                                       | refuses `login` when the endpoint cannot complete OAuth                              |
| `beeper/client.ts`                                                                                                             | `BeeperAdapter`: the only place that talks to Beeper HTTP                            |
| `beeper/types.ts`                                                                                                              | domain types: `ChatSummary`, `MessageSummary`, `Account`, `ServerInfo`               |
| `beeper/errors.ts`                                                                                                             | `BeeperError` and `normalizeError` (typed `BeeperErrorKind`)                         |
| `beeper/capabilities.ts`                                                                                                       | `detectCapabilities(ServerInfo)`                                                     |
| `beeper/watch.ts`, `watch-protocol.ts`                                                                                         | WebSocket live events: `startWatch`, reconnect, event parsing                        |
| `beeper/config.ts`                                                                                                             | `resolveConfig()`: endpoint, config.json parsing and validation                      |
| `beeper/keychain.ts`                                                                                                           | `BEEPER_ACCESS_TOKEN` env then macOS Keychain read; `resolveToken`                   |
| `beeper/oauth.ts`, `oauth-loopback.ts`                                                                                         | OAuth 2.0 PKCE (S256), dynamic client registration, loopback server                  |
| `beeper/auth-session.ts`                                                                                                       | `login`, `logout`, `currentAccessToken`, `resolveActiveToken`                        |
| `beeper/token-store.ts`                                                                                                        | OAuth session persistence via `Bun.secrets` (`SecretStore` interface)                |
| `beeper/secret-file-store.ts`                                                                                                  | AES-256-GCM file fallback for headless Linux without a keyring                       |
| `beeper/redact.ts`                                                                                                             | log/diagnostic redaction                                                             |
| `beeper/fixtures.ts`                                                                                                           | synthetic data used by adapter tests                                                 |
| `state/types.ts`                                                                                                               | `AppState`, `AppEvent`, `initialState`, constants (`MAX_MESSAGES_PER_CHAT`)          |
| `state/reducer.ts`                                                                                                             | pure `reduce(state, event)`                                                          |
| `state/store.ts`                                                                                                               | `createStore`: tiny observable wrapper over `reduce`                                 |
| `state/selectors.ts`                                                                                                           | derived view data (`selectInboxRows`, `selectNetworkRail`, ...)                      |
| `state/capabilities.ts`                                                                                                        | `checkCapability(chat, 'reply'\|'archive'\|'react')`, shared notice text             |
| `state/reactions.ts`                                                                                                           | action-menu items and quick reactions                                                |
| `state/message-layout.ts`                                                                                                      | message to exact rows (`layOutMessages`, `IMAGE_BLOCK_ROWS = 8`)                     |
| `state/unread.ts`                                                                                                              | `findUnreadAnchor`: first unread inbound message, and whether older pages are needed |
| `state/emoji-data.ts`                                                                                                          | curated emoji list + full Unicode set (`emojibase-data`) and `searchEmoji`           |
| `tui/clipboard-text.ts`                                                                                                        | `writeClipboardText` (`y` yank, stdin) and `readClipboardText` (Ctrl+V text paste)   |
| `state/conversation-scroll.ts`                                                                                                 | viewport math and column geometry constants                                          |
| `state/message-html.ts`                                                                                                        | HTML to styled runs (`htmlToStyledLines`)                                            |
| `state/message-format.ts`                                                                                                      | time, size, attachment label, status marker                                          |
| `state/text-width.ts`                                                                                                          | `displayWidth`, `toGraphemes` (wide-glyph aware)                                     |
| `store/store.ts`, `schema.ts`, `persistence.ts`                                                                                | SQLite UI store, migrations, debounced write-through                                 |
| `tui/launch.ts`                                                                                                                | composition root: wires adapter, store, watch, persistence, renderer                 |
| `tui/desktop-launch.ts`                                                                                                        | cold start: launch Beeper Desktop if a loopback endpoint isn't answering             |
| `tui/runtime.ts`                                                                                                               | side effects: `bootstrap`, `openChat`, `submitSend`, `applyWatchEvent`, ...          |
| `tui/app.tsx`                                                                                                                  | root component: global key handler, layout, overlays                                 |
| `tui/components/*.tsx`                                                                                                         | panes and overlays (see section 5)                                                   |
| `tui/keymap.ts`                                                                                                                | `KEYMAP` table, `resolveKey`, `applyKeymapOverrides`, `helpGroups`                   |
| `tui/theme/`                                                                                                                   | `theme.ts` (tokens, built-ins), `resolve.ts` (registry), `context.tsx`               |
| `tui/compose-editor.ts`                                                                                                        | pure compose-box editing logic                                                       |
| `tui/navigation.ts`, `fuzzy.ts`, `message-search.ts`                                                                           | nav helpers, fuzzy chat search, local message search                                 |
| `tui/image-decode.ts`, `image-scale.ts`, `image-pipeline.ts`, `image-worker*.ts`, `image-preview-cache.ts`, `media-preview.ts` | image pipeline                                                                       |
| `tui/os-open.ts`, `notify.ts`                                                                                                  | open/save files, notifier command spawn and redacted args                            |
| `tui/terminal-status.ts`                                                                                                       | unread count in terminal title / tmux window name                                    |
| `tui/demo.ts`, `demo-scenarios.ts`                                                                                             | synthetic `Gateway` and looping `--demo` scenarios                                   |
| `tui/frame-profiler.ts`, `profile.ts`                                                                                          | perf tooling                                                                         |
| `packaging/homebrew.ts`                                                                                                        | Homebrew formula generator (fix the generator, never the tap output)                 |

## 3. Architecture

```
Beeper Desktop / Server Client  (HTTP /v1/*, WS /v1/ws)
        |
BeeperAdapter (beeper/client.ts)  <- normalizes errors, paging, capabilities
        |  satisfies `Gateway` (tui/runtime.ts); demo mode swaps in createDemoGateway()
runtime.ts functions  --dispatch(AppEvent)-->  Store (state/store.ts) -- reduce()
        ^                                           |
startWatch (beeper/watch.ts) -- applyWatchEvent      | subscribe / getState
                                                    v
                          selectors (state/selectors.ts) -> OpenTUI React components
```

Key rules (from `AGENTS.md` invariants):

- All Beeper I/O is in `apps/cli/src/beeper/`. Never `fetch` Beeper elsewhere.
- All state change is `store.dispatch(event)` into the pure reducer.
  Components render state and call callbacks; they never call the adapter or mutate state.
- `state/` must never import from `tui/`.
  Pure math the reducer needs (`conversation-scroll.ts`, `message-layout.ts`) lives in `state/`.
- Never send except on an explicit user send action.
- Degrade visibly: missing capability or dead endpoint gives a named notice, not a dead control.

### Boot sequence (`tui/launch.ts`, `launch(options)`)

1. `resolveConfig()`, build theme registry (built-ins plus `<config dir>/themes/*.json`).
2. If the endpoint is loopback and `getInfo()` fails, `ensureDesktopRunning` starts Beeper Desktop
   (macOS `open -a Beeper`; Linux `~/Applications/Beeper.AppImage --no-sandbox`, else
   `gtk-launch beeper`) and polls up to 30s. Best-effort: failure falls through to the normal
   unreachable state. Remote endpoints are never launched.
   Token via `resolveActiveToken` and `new BeeperAdapter({ endpoint, accessToken })`
   (or `createDemoGateway()` when `--demo`).
3. `applyKeymapOverrides(config.keymap)` (throws on unknown command or empty keys).
4. `createStore(initialState + theme.density/name)`.
5. `attachPersistence(openUiStore(), store)` (skipped in demo).
6. `createStatusWriter()` for unread count in title (skipped in demo).
7. `new ImagePreviewCache({ download })`.
8. `createCliRenderer()`, resolve `system` theme via `renderer.waitForThemeMode(200)`.
9. `createRoot(renderer).render(<App ... />)` with `onQuit/onRefresh/onOpenChat/onLoadOlder/onSend/
onRetry/onSearchMessages/onArchiveChat/onOpenAttachment/onSaveAttachment/onReact` callbacks.
   Each callback is a thin closure over a `runtime.ts` function.
10. `bootstrap(gateway, dispatch)`, then (demo) `runDemoScenario`.
11. If a token exists, `startWatch`; `onEvent` runs `applyWatchEvent` plus the notify hook;
    `onStatus` dispatches `connection/changed` and calls `resyncAfterReconnect` on reconnect.

### Side effects live in

| Where                    | What                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------- |
| `tui/runtime.ts`         | async functions taking `(gateway, dispatch, getState?, ...)`; never throw into the UI |
| `tui/launch.ts`          | wiring, watch lifecycle, notifier, quit/cleanup                                       |
| `tui/os-open.ts`         | `openFile`, `saveToDownloads`, `runNotifier`                                          |
| `store/persistence.ts`   | debounced (400 ms) write-through of drafts, last view, chat cache                     |
| `tui/terminal-status.ts` | terminal title / tmux window name                                                     |
| `beeper/*`               | network, keychain, OAuth                                                              |

`runtime.ts` is the testable seam: `Gateway` is an interface, tests pass a fake.
Functions: `bootstrap`, `refreshChats`, `openChat`, `submitSend` (optimistic `send/requested`
then `send/succeeded|failed`), `retrySend`, `runMessageSearch`, `archiveChat`, `sendReaction`, `submitEdit`,
`openAttachment`, `saveAttachment`, `loadOlderMessages`, `applyWatchEvent`,
`resyncAfterReconnect`, `watchStatusToConnection`.

### State (`state/types.ts`)

`AppState` highlights (read the file for all fields):

- Data: `connection`, `accounts`/`accountOrder`, `chats`/`chatOrder`,
  `messagesByChat: Record<string, ChatMessages>` (capped at `MAX_MESSAGES_PER_CHAT = 200`),
  `server`, `error`, `notice`, `drafts`.
- Navigation: `focus` (`'rail'|'inbox'|'conversation'|'compose'`), `overlay` (`Overlay`),
  `selectedChatId`, `selectedMessageId`, `replyTo`, `editing`, `unreadAnchor`, `railCursor`, `filter`
  (`{ scope, archived, unreadOnly }`), `searchQuery`, `messageSearch`.
- Viewport: `conversationOffset` (rows scrolled up), `viewportRows`, `viewportCols`
  (measured by the App, sent via `viewport/measured`), `newMessagesBelow`, `olderPagePending`.
- Cursors: `actionCursor`, `emojiCursor`, `emojiQuery`/`emojiResultCursor` (emoji search), `settingsCursor`, `themeCursor`.
- Look: `density` (`'comfortable'|'compact'`), `themeName`.

`Overlay` values: `none | search | help | messageSearch | conversationActions | emojiPicker |
settingsMenu | themePicker`.
Pending (optimistic) messages sort after server ones via `PENDING_SORT_PREFIX` (`\uFFFF`).

### Reducer pattern

`AppEvent` is a discriminated union on `type`, named `noun/pastTenseOrIntent`, for example
`chats/loaded`, `message/received`, `messages/replaced`, `chat/selected`,
`messageSelection/moved`, `reply/started`, `edit/started`, `message/edited`, `focus/changed`, `overlay/opened`,
`viewport/measured`, `actionMenu/moved`, `themePicker/moved`, `filter/scopeCycled`,
`rail/cursorMoved`, `density/toggled`, `theme/selected`, `messageSearch/*`, `notice/shown`,
`draft/changed`, `send/requested|succeeded|failed|retried`, `error/raised`.
`reduce(state, event)` in `state/reducer.ts` is a pure `switch (event.type)`.
Returning the same `state` reference means "no-op" and the store skips notifying listeners
(so guard no-ops, which also prevents `viewport/measured` render loops).
Selectors in `state/selectors.ts` derive everything the views need; add derived data there,
not in components.

## 4. Auth and config

### Token sources (`beeper/keychain.ts`, `auth-session.ts`, `token-store.ts`)

`resolveActiveToken` order: explicit token (`BEEPER_ACCESS_TOKEN` env, then macOS Keychain entry
service `beeptui` account `access-token`, read via `security ... -w`), else a stored OAuth
session (refreshed if expired; a failed refresh returns the stale token so the API reports 401).
The Keychain write path intentionally does not exist (argv would expose the secret).
Read-only tokens authenticate but sends return 403, mapped to `unauthorized`
(tokens need the `write` scope).

### Environment variables

| Var                   | Effect                                                            |
| --------------------- | ----------------------------------------------------------------- |
| `BEEPER_ACCESS_TOKEN` | access token, highest precedence                                  |
| `BEEPTUI_ENDPOINT`    | endpoint URL or a name from config `endpoints`; beats config file |
| `XDG_CONFIG_HOME`     | config dir base, default `~/.config`                              |
| `XDG_STATE_HOME`      | SQLite dir base, default `~/.local/state`                         |

Default endpoint: `http://127.0.0.1:23373` (`DEFAULT_ENDPOINT`).
Plain `http` is refused unless the host is loopback (`validateEndpoint`).

### Files

| Path                                                 | Content                                     |
| ---------------------------------------------------- | ------------------------------------------- |
| `$XDG_CONFIG_HOME/beeptui/config.json`               | user config (never tokens)                  |
| `$XDG_CONFIG_HOME/beeptui/themes/*.json`             | user themes                                 |
| `$XDG_CONFIG_HOME/beeptui/secrets.enc`, `secret.key` | encrypted fallback secret store (mode 0600) |
| `$XDG_STATE_HOME/beeptui/ui.db`                      | SQLite UI store                             |

### `config.json` schema (parsed in `beeper/config.ts`; all keys optional)

```jsonc
{
  "endpoint": "http://127.0.0.1:23373", // URL or a key of "endpoints"
  "endpoints": { "remote": "https://host" }, // name -> http(s) URL
  "notify": { "command": ["my-notifier"] }, // NotifyConfig; receives network only
  "keymap": { "move-down": ["j", "down"] }, // command -> key tokens
  "readReceipt": "👀", // glyph on our latest seen/replied-to message (default 👀)
  "theme": {
    "name": "dracula", // built-in or themes/<file>
    "density": "compact", // comfortable | compact
    "networkColors": { "WhatsApp": "#25d366" }, // hex only
  },
}
```

Invalid shapes throw a clear error naming the file and field.
`ResolvedConfig` carries `endpoint, endpoints, configPath, notify, keymap, theme, readReceipt`.

### OAuth / PKCE (`beeper/oauth.ts`, `oauth-loopback.ts`, `auth-session.ts`)

`beeptui login`: `classifyEndpoint` + `loginPreflight` (refuse if remote access disabled),
`adapter.getInfo()` discovers `ServerInfo.oauth` endpoints, dynamic client registration (RFC 7591),
PKCE S256 only, CSRF `state`, loopback redirect server (`startLoopback`), browser via `openUrl`,
code exchange, then `saveAuth({ clientId, tokens })`.
`beeptui logout` revokes (best effort) and `clearAuth()`.
`doctor` can introspect token scopes (RFC 7662) via `introspectToken`.
Secrets are never logged, put in errors, or passed in argv.

### Secret store (`beeper/token-store.ts`)

`SecretStore { get, set, delete }`, default `Bun.secrets` (OS credential store,
service `beeptui`, name `oauth-session`).
`getDefaultStore()` probes once and falls back to `createFileSecretStore(dirname(configPath))`
(AES-256-GCM) when no keyring exists.
Tests inject an in-memory `SecretStore`; never touch the real keychain in tests.

### SQLite UI store (`store/`)

Path: `$XDG_STATE_HOME/beeptui/ui.db` (`:memory:` allowed for tests).
Holds only non-authoritative state: tables `drafts(chat_id, text, updated_at)`,
`view_state(id=1, last_selected_chat_id, scroll_anchor_message_id, theme_name)`,
`chat_cache(id, account_id, network, title, type, unread_count, is_archived, is_muted,
last_activity)`, `mute_expiry(chat_id, until)`, plus `schema_meta(version)`.
No message bodies, no tokens.
Migrations are forward-only in `MIGRATIONS` (`store/schema.ts`): append a function, never edit
a shipped one.
The scroll anchor is saved but not yet restored on startup (tracked follow-up).

### Watch protocol (`beeper/watch.ts`, `watch-protocol.ts`; details in `LEARNINGS.md`)

Endpoint `/v1/ws` (URL from `info.endpoints.ws_events`, upgraded to `ws://`), Bearer header.
After `ready`, send `{type:'subscriptions.set', chatIDs:['*']}`.
Events: `message.upserted` (full messages), `chat.upserted` (refetch chat), `message.deleted`,
`chat.deleted`; `seq` is monotonic.
`WatchStatus`: `connecting | connected | reconnecting | closed`.
Beeper API pitfall: message paging `direction` is `'before' | 'after'`.

## 5. TUI specifics

### Components (`tui/components/`)

`NetworkRail` (accounts and filters, Settings/Archived entries), `InboxPane`, `ConversationView`
(draws `visibleRows` of layouts, `ImageSlice` for image rows), `Compose`, `StatusBar`
(context-aware hints), and overlays `SearchPalette`, `MessageSearchPalette`, `HelpOverlay`,
`ConversationActionMenu`, `EmojiPicker`, `SettingsMenu`, `ThemePicker`.
Overlays float via `position: 'absolute'` + `zIndex` over mounted panes (do not unmount panes).

### Keymap (`tui/keymap.ts`)

`KEYMAP: readonly Binding[]`, each `{ keys, display, command, description, context }`.
`Command` is a string union; `KeyContext` is `global|inbox|conversation|compose`.
`helpGroups()` builds the help overlay from `KEYMAP` plus static `RAIL_HELP`,
`MESSAGE_SELECT_HELP`, `COMPOSE_HELP` arrays (hand-written for keys outside `KEYMAP`).
`resolveKey(event, keymap)` matches by normalized token (`g`, `shift+g`, `down`) then by raw
`key.sequence` (needed for punctuation like `/ ? [ ]`).
User rebinds replace a command's `keys` (`applyKeymapOverrides`); `COMMANDS` validates names.
Dispatch happens in the `useKeyboard` handler in `tui/app.tsx` (a `switch (match.command)` per
focus). Handlers read `store.getState()` per keypress, never render-closure state.
Compose focus bypasses the global keymap entirely.

### Theming (`tui/theme/`)

Tokens (`Theme` in `theme.ts`): `fg muted selectionBg selectionFg border borderFocused accent
warning danger success menuBg`.
Built-ins: `system` (dark/light via terminal mode, `systemThemeForMode`), `default`, `dracula`
(`BUILTIN_THEMES`).
User themes: partial JSON files in `<config dir>/themes/`; missing tokens inherit `DEFAULT_THEME`;
values must be hex (`parseThemeFile`, `TOKEN_KEYS` in `resolve.ts`).
A user theme's own `selectionBg`/`selectionFg` override the built-in selection colours (built-ins use the `muted` colour as the selection background).
A theme picked in the TUI (picker or `t`) is saved to `view_state.theme_name` and beats `theme.name` in config on the next launch; an untouched session keeps following config.
Components call `useTheme()` (`context.tsx`); never hardcode hex.
Per-network accent colors come from `theme.networkColors`.

### Merged chats

Beeper reports a merged chat as a `matrix`/`Beeper` chat with `merge.chatIDs` (the per-platform chats, retrievable by id but absent from the chat list).
`mapChat` sets `network` to `Merged` and `mergedChatIds`; the rail gets a `merged` scope (`MERGED_SCOPE_ID`) that only lists them, and account scopes exclude them.
Opening one resolves each source's network (`merge/sourcesLoaded`).
The default target is the platform of the latest message in the merge, yours or theirs (`sendTargetIndex`, matched on the source's `chatId` or `accountId`), else the first source.
Tab in Conversation or Compose cycles the target (`merge/targetCycled`, `selectSendTarget`); the Compose title shows `→ <network>`.
Sends go to the underlying chat (`SendParams.targetChatId`) while the optimistic message stays in the merged chat.

### Message layout and the row-exact viewport

- `layOutMessage(s)` in `state/message-layout.ts` turns a message into `LayoutRow`s:
  `header` (sender, then the muted time right beside it), `body` (styled runs), `blank` (separator, dropped in
  compact), `image` (fixed `IMAGE_BLOCK_ROWS = 8` block), `divider` (`tone: 'date'` on a change of
  local day, `tone: 'unread'` above `unreadAnchorId`, `tone: 'platform'` where a merged chat's next message comes from a different platform, shown as `via <network>`). Dividers sit at the top of the following
  message's block, so scroll maths needs no special case; the caret lands on the `header` row.
  The view words date dividers (`formatDayLabel`, `now` injected).
- Own messages (`alignOwn`, on in the reducer and the view): wrapped at 70% of the width and
  right-aligned via a per-row `indent`, sharing one left edge; image rows carry `own` and the view
  shifts them by `blockCols - entry.cols`. Sender names are coloured per `senderId` (`nameColor`),
  yours with `accent`.
- Times and day keys use the local timezone (`formatTime`, `dayKey` in `message-format.ts`).
  Tests pin `TZ=UTC` via `bunfig.toml` + `test-setup.ts`.
- Unread anchor: `openChat` (given `getState`) pages back, at most `MAX_UNREAD_PAGES = 10`,
  until the first unread inbound message is loaded, then dispatches `unreadAnchor/set`, which
  selects it and scrolls to it. It is cleared when the chat changes.
- The reducer uses the same layout functions as the view, so row counts agree by construction.
  The App measures the pane and dispatches `viewport/measured { rows, cols }`; use
  `conversationContentWidth(cols, density)` and `conversationCapacity(height, density)`.
- Geometry constants (`NARROW_WIDTH = 80`, `NET_RAIL_WIDTH = 8`, `CHAT_RAIL_WIDTH = 32`,
  `CARET_GUTTER = 2`, `CHROME_ROWS`, `CHROME_ROWS_COMPACT`) live in `conversation-scroll.ts`.
  Changing chrome rows means updating these and re-verifying against a real render.
- "Scrolled up" means `conversationOffset > 0`.
- Rules: stacked rows get `height: 1` and `flexShrink: 0`; the gutter is its own fixed-width box
  (no hanging indent in `<text>`); always draw the hint row (blank when idle) so chrome is constant;
  `●` is 2 cells wide (use `displayWidth`).
- Window eviction: at `MAX_MESSAGES_PER_CHAT` (200) arrivals evict the oldest; the reducer
  sets `hasMoreOlder` so older history stays reachable via paging (`↑` at the oldest loaded
  message sets `olderPagePending`, the App fetches, `messages/loaded` clears it).

### Image pipeline

`assets.download` (via `Gateway.downloadAttachment`, returns a `file://` blob path, normalize with
`toLocalPath`) then `decodeImage` (PNG/JPEG only, `MAX_IMAGE_PIXELS = 16_000_000`), then
`fitToBlock`/`scaleRgba` (box filter), cached in `ImagePreviewCache` (LRU, bounded concurrency),
drawn by `ImageSlice` as supersampled half-blocks scissored to the image rect
(`drawSuperSampleBuffer` is unbounded horizontally, so always push a scissor).
Loading shows a pending placeholder; failures, WebP/HEIC, oversize keep the text placeholder.
On a terminal that reports `kitty_graphics` (Ghostty, kitty), the cache
instead scales to the block's real pixel size and `KittyImages` (`kitty-images.ts`) transmits it
once as a kitty _virtual placement_ through `renderer.writeOut`.
`ImageSlice` then draws Unicode placeholder cells (`kitty-graphics.ts`: U+10EEEE + row/column
diacritics, fg colour = image id), so the image is still cell content.
Evicting a cache entry deletes its terminal image.
`shouldUseKittyImages` (`media-preview.ts`) decides.
Inside tmux it needs `allow-passthrough on` and a kitty-family outer terminal (asked once via
`queryTmuxHost`), and each escape is wrapped in a tmux DCS envelope (`wrapForTmux`).
GNU screen stays on cells. `BEEPTUI_IMAGES=cells|kitty` overrides.
Everything else keeps half-blocks (`docs/DECISIONS.md` 2026-08-07, 2026-12-01).
Decode + fit + scale (`image-pipeline.ts`, pure) run in a short-lived Worker per job
(`image-worker.ts`, driven by `image-worker-client.ts`), so a big JPEG never freezes the UI.
Tests use the in-thread default runner.

Videos reuse the same block. The cache's `video` flag swaps "download and read the file" for a poster source
(`createPosterSource` in `video-poster.ts`: download, `ffmpeg` writes one PNG frame to stdout, then the
downloaded file is deleted unless playing; `mxc://` ids only, never `localmxc://`). Only a frame is kept, so
thumbnails don't leave large videos on disk. Playing downloads the video again; Beeper reports no byte
progress, so the notice shows size and elapsed time.
The layout adds a `▶ video · v to play` row under the poster. `v` opens the viewer popup on the poster;
`⏎` or `p` plays it through `playVideo` (`runtime.ts`) and `createVideoPlayer` (`video-play.ts`),
which suspends the renderer and runs `mpv --vo=kitty --vo-kitty-use-shm=yes` on the terminal, then resumes
and invalidates the preview cache (the terminal's images are rebuilt). Needs `ffmpeg` (poster) and `mpv`
(playback) on `PATH`; without them the poster stays a text placeholder and play shows a named notice (`o` still
opens the file externally). Playback is full-screen, not inline. In tmux with `allow-passthrough on` and a kitty-family outer terminal, mpv's stdout is piped and each kitty escape
is wrapped for tmux (`createApcWrapper`, with the terminal size passed as `--vo-kitty-*` because a pipe can't be asked).
Otherwise tmux and screen get `--vo=tct` (truecolor half-blocks), since the picture would be dropped.
A link straight to a video file in a message's text (`firstVideoLink`) plays on `v` with no thumbnail (`playVideoLink`):
mpv streams it, `--ytdl=no`, nothing is fetched until pressed (`docs/DECISIONS.md` 2026-12-08).
The compiled binary embeds the worker as an extra entrypoint
(`bun build src/cli/index.ts src/tui/image-worker.ts --compile`); `workerUrl()` resolves it.
The viewer popup (`v`) asks the cache with `priority` (front of the queue); closing it calls
`cancelPriority()`, which terminates a running decode and drops the entry.
The download itself is not abortable; its result is discarded.
Opening attachments copies extension-less blobs to a typed temp name first.

Links in a message (`src/state/links.ts`, http/https only, HTML hrefs included) open from `o` when the message has no attachment.
One link opens in the default browser via `openUrl` (`os-open.ts`); several show the `linkMenu` picker.

### Yank and notifications

`y` on a message copies its plain text via `tui/clipboard-text.ts` (text goes over stdin, never
argv) and shows a notice with the result.
`shouldNotify` (`tui/notify.ts`) skips muted chats.
The reaction picker's `/` opens an `emojiSearch` overlay (type, or paste an emoji). It searches a curated list first, then the full Unicode set from the bundled `emojibase-data` (no skin-tone variants).

Custom emojis (message-body `<img data-mx-emoticon>` and reactions with an `imgURL`) are display-only: `StyledRun.emoji` carries the `mxc://` URL, `ConversationView.renderRun` swaps the U+FFFD fallback for a 1-cell kitty placeholder once `ImagePreviewCache` has the image, and sending custom emojis is not supported (see `docs/DECISIONS.md`).

`v` on a message with an image opens the `imageViewer` overlay (`tui/components/ImageViewer.tsx`): a centered popup that asks the same `ImagePreviewCache` for a larger block (terminal size minus margins), so kitty and cell rendering both work.
Esc, q, v or ⏎ close it.

`K` on a message opens the `messageInfo` overlay (`tui/components/MessageInfo.tsx`, data from `state/message-info.ts`): sender, full time, wrapped text, reactions (one row per key, grouped, with the reactors' names from `reactorNames` over the loaded messages and custom emojis drawn like the inline ones; unknown reactors show as `Someone`), the attachment line (Beeper allows one per message) with an image or video-poster preview via `ImagePreviewCache`, and the message's links.
`j`/`k` move `linkCursor` (reuses `linkMenu/moved`); ⏎ opens the highlighted link, `o` the attachment (else the link), `d` saves the attachment, `p` plays a video attachment or a video link, `y` copies the text, PgUp/PgDn or Ctrl+U/Ctrl+D scroll long text (`infoScroll`, `messageInfo/scrolled`), Esc/q/K close.

### Pasting images into compose (`tui/clipboard-image.ts`)

Ctrl+V in compose reads a PNG or JPEG off the Linux clipboard (`wl-paste`, then `xclip`; macOS later).
If there is no image it falls back to plain text (`readClipboardText`: wl-paste, xclip, xsel, pbpaste) inserted at the cursor.
`onPasteImage` resolves to `{ image: true }`, `{ text }`, or a failure reason (shown as a notice).
The bytes land in `state.pendingImages[chatId]` (memory only, 10 MB cap) and an `[Image]` token is inserted at the cursor.
Deleting the token drops the image.
Beeper takes one attachment per message, so a second paste is refused with a notice.
On send, `attemptSend` uploads via `assets.uploadBase64`, then sends with `attachment.uploadID`.
A failed upload fails the send; the message is never sent without its image.
`launch.ts` keeps sent images by clientId so a retry re-attaches them.

### HTML to terminal

`hasHtml` detects markup (including anchors); `htmlToStyledLines` produces `StyledLine[]` of
`StyledRun`s (bold/italic/code/link etc.), `decodeEntities` handles entities, `htmlToPlainText`
is the fallback for search/previews.
`message-layout.ts` wraps runs by display width using `text-width.ts`.

### Capability gating per network

Adapter maps per-chat capability flags onto `ChatSummary.canReply/canArchive/canReact`.
`checkCapability(chat, 'reply'|'archive'|'react')` (`state/capabilities.ts`): explicit `false`
gives the shared notice "`<Capability> not available for <network> via Beeper.`" via
`notice/shown`; `true` or absent allows (attempt, then degrade on error).
Server-level capabilities: `beeper/capabilities.ts`.
Message search verifies scope client-side (`scopeHonored`).

### Demo mode

`beeptui --demo [full|live|replies|images]` (or `--demo=name`).
`createDemoGateway()` (`tui/demo.ts`) returns a synthetic `Gateway`; no auth, no watch, no
persistence, no title writes.
`DEMO_SCENARIOS` in `demo-scenarios.ts` are looping cycles of timed `AppEvent`s
(`{ at, event }`, `periodMs`, `openChatId`) starting with `messages/replaced` resets.
Unknown scenario exits 2 before the terminal is touched.
Fixture data is fake with fixed ids and timestamps; keep it that way (invariant 9).

## 6. Recipes

### Add a keybinding or command

1. Add the name to the `Command` union in `tui/keymap.ts`.
2. Add a `Binding` to `KEYMAP` with `keys`, `display`, `description`, `context`.
   The help overlay regenerates from it (`helpGroups`).
   Keys not expressible in `KEYMAP` (modal-only ones) go in `RAIL_HELP`/`MESSAGE_SELECT_HELP`/
   `COMPOSE_HELP` so help stays accurate.
3. Handle `case '<command>'` in the right focus branch of the `useKeyboard` handler in
   `tui/app.tsx`; dispatch an event or call a prop callback.
4. Update tests (`tui/keymap.test.ts`, `tui/app.test.tsx`).
5. Users rebind via config `keymap`; no extra work, since `COMMANDS` derives from `KEYMAP`.

### Add a reducer action

1. Add a variant to `AppEvent` in `state/types.ts` (`noun/verb`), and state fields to
   `AppState` plus `initialState` if needed.
2. Add a `case` in `reduce` (`state/reducer.ts`); return the same `state` for no-ops.
3. Write the reducer test first (section 7).
4. Expose derived data via a selector in `state/selectors.ts`.
5. Dispatch from `runtime.ts` (async work) or `app.tsx` (pure UI intent).

### Add a component or overlay

1. Create `tui/components/Foo.tsx`; take state-derived props plus callbacks; use `useTheme()`.
2. For an overlay: add a value to `Overlay` in `state/types.ts`, handle `overlay/opened` and
   closing in the reducer, render it in `app.tsx` (absolute + `zIndex`, panes stay mounted),
   capture input in the overlay branch of the key handler, and add the status bar hint
   (`StatusBar.tsx`) so hints stay truthful.
3. Give stacked rows `height: 1` and `flexShrink: 0`.
4. Add a component test with `testRender` and an entry in help if it has keys.

### Add a CLI subcommand

1. Add a `case` in `main()` in `cli/index.ts` and a line in `USAGE`.
2. Put logic in `cli/<name>.ts` as a pure function with injected context (`buildContext()` gives
   `endpoint`, `adapter`, `hasToken`); return `{ output, code }` like `runStatus`.
3. Support `--json` where output is structured; test with injected fakes.
4. Lazy-import anything that pulls the native renderer (as `launch` does).
5. Never print tokens or message content.

### Add a config option

1. Extend `ResolvedConfig` (and types such as `ThemeConfig`) in `beeper/config.ts`.
2. Add a `parseX(parsed, configPath)` that validates and throws
   `Invalid Beeper config file ("x" must be ...): <path>`; call it in `resolveConfig`.
3. Consume it in `tui/launch.ts` (seed the store or pass props to `App`).
4. Add tests in `beeper/config.test.ts` using injected `env`, `homedir`, `readFile`.
5. Document it in `README.md` and section 4 here. Secrets never go in config.

### Add a theme token

1. Add the field (with a doc comment) to `Theme` in `tui/theme/theme.ts` and set it in
   `DEFAULT_THEME`, `DRACULA_THEME`, `SYSTEM_LIGHT` (`SYSTEM_DARK` derives from default).
2. Add the key to `TOKEN_KEYS` in `tui/theme/resolve.ts` so theme files may set it.
3. Use it via `useTheme()` in components.
4. Update theme tests.

### Add a theme

Built-in: define a `Theme` constant and add it to `BUILTIN_THEMES`.
User: drop a JSON file with hex tokens into `<config dir>/themes/`.

### Add a database migration

Append a function to `MIGRATIONS` in `store/schema.ts` and extend `store/store.ts` accessors.

## 7. Testing

- Runner: `bun:test` (`import { describe, expect, test } from 'bun:test'`); Vitest is a recorded
  deviation in `DEVIATIONS.md`.
- Tests are colocated: `foo.ts` has `foo.test.ts` (or `.test.tsx`) beside it.
  Big suites: `state/reducer.test.ts`, `tui/app.test.tsx`, `tui/runtime.test.ts`,
  `tui/smoke.test.tsx`.
- Fixtures: synthetic only (`beeper/fixtures.ts`, local helpers like `chat()` and `msg()` in test
  files, `tui/demo.ts`). Live Beeper is a manual smoke step, never a test dependency.
  Fake tokens must be low entropy (e.g. `example-placeholder-token-value`) or gitleaks trips.
- Reducer test: build state with `reduce(initialState, event)` chains, assert on the result.
  Row-based assertions must lay out at the width the reducer derives
  (`conversationContentWidth(120, 'comfortable')`), as in `state/reducer.test.ts`.
  ```ts
  test('density toggles', () => {
    const s = reduce(initialState, { type: 'density/toggled' })
    expect(s.density).toBe('compact')
  })
  ```
- Component test: `testRender` from `@opentui/react/test-utils`, seed a store with
  `createStore()` plus dispatches, render `<App store=... />`, send keys via `mockInput.pressKeys`,
  `await renderOnce()` after state changes, assert on `captureCharFrame()`.
  See `tui/app.test.tsx` (`seededStore()`).
  Esc is ambiguous in terminals, so test its alias (`h`, left).
- Runtime tests pass a fake `Gateway` to `bootstrap`/`openChat`/etc. and a recording `dispatch`.
- Adapter tests inject the SDK `fetch`; OAuth tests use a fake auth server; secret store tests use
  in-memory `SecretStore`.
- Gate: `bun run verify`.
  Lefthook (`lefthook.yml`): pre-commit runs eslint --fix, prettier, and `gitleaks git --staged`
  (hard-fails if gitleaks is not installed, `brew install gitleaks`); commit-msg runs commitlint
  (conventional commits); pre-push runs `bun run verify`.
  CI (`.github/workflows/ci.yml`) reruns verify, builds www, and gitleaks-scans full history.

## 8. Conventions and pitfalls

- TS strict plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` (use conditional spreads
  like `...(x !== undefined ? { x } : {})`), `verbatimModuleSyntax` (use `import type`),
  `noUnusedLocals`.
- Dependencies: exact-pin `@opentui/*` (core and react together); TypeScript pinned to 6.x
  (typescript-eslint does not support 7); new dependencies need justification
  (`DECISIONS.md`); `@opentui/keymap` is deliberately unused.
- `DEVIATIONS.md` records divergence from `docs/STANDARDS.md`; add an entry rather than silently
  diverging.
- Docs workflow: plans in `docs/plans/backlog/` then `active/` then `done/`
  (template `docs/plans/_TEMPLATE.md`).
  Orient on `docs/STATUS.md` and `docs/plans/active/`; log gotchas in `LEARNINGS.md`,
  decisions in `docs/DECISIONS.md`, narrative in `docs/JOURNAL.md`.
  Releases need `docs/releases/<tag>.md` and a stamped `apps/www/src/data/release.json`.
- Commits must be publishable: no real chats, names, tokens, endpoints in code, fixtures, docs,
  or commit messages.
- Prettier rewraps markdown: do not start a continuation line with `+` or `-`.
- Branch from `main`, not from another feature branch.

### Known bugs and gotchas

- Keyboard input is dead in raw iTerm2 (works under tmux); untracked fix, see `docs/STATUS.md`.
- Threaded renderer owns stdout: never write raw escapes with `process.stdout.write`.
- `useKeyboard` closures go stale when keys arrive faster than re-render; use `store.getState()`
  or a ref (the compose editor uses a ref).
- Unfocused-state key hints must match reality (compose and overlays capture input).
- Beeper quirks: paging `direction` is `before|after`; transient 400 during desktop sync;
  writes need the `write` scope; asset downloads are `file://` extension-less blobs.
- Running an OpenTUI `.tsx` outside the project tree fails to resolve `react/jsx-dev-runtime`.
- Scroll anchor persistence is write-only for now.

### Do not

- Spawn or scrape the `beeper` CLI, or call Beeper outside `beeper/`.
- Mutate state or call the adapter from components.
- Scatter key handling outside `tui/keymap.ts` plus the handler in `tui/app.tsx`.
- Send messages implicitly (launch, reconnect, focus, retry ambiguity).
- Log tokens, message content, or put them in titles or argv; add telemetry or update checks.
- Accumulate unbounded messages; add a conditional chrome row; import `tui/` from `state/`.
- Edit shipped migrations, or fix the Homebrew tap output instead of `packaging/homebrew.ts`.
- Remove `output: 'export'` from `apps/www` without recording a deviation.

## Muting

`m` in the chat list opens the mute menu (`state/mute.ts`, `MuteMenu.tsx`): Unmute (when muted),
5/15/30 minutes, 1/3 hours, Forever.
Beeper's mute is a boolean (`chats.update({ isMuted })` via `setMuted`), so timed mutes are
client-side: `muteChat` mutes and records `muteUntil[chatId]` (persisted in `mute_expiry`), and
`expireMutes` (run after bootstrap and every 30s) unmutes lapsed chats.
A timed mute therefore only lapses while beeptui is running.
