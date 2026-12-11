import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createCliRenderer, type CliRenderer } from '@opentui/core'
import { ImagePreviewCache } from '@/tui/image-preview-cache.ts'
import { workerRunner } from '@/tui/image-worker-client.ts'
import { KittyImages } from '@/tui/kitty-images.ts'
import { queryTmuxHost, shouldUseKittyImages, wrapForTmux } from '@/tui/media-preview.ts'
import { createRoot } from '@opentui/react'
import { createElement } from 'react'
import { BeeperAdapter, resolveActiveToken, resolveConfig } from '@/beeper/index.ts'
import { ensureDesktopRunning, isLocalEndpoint, startBeeperDesktop } from '@/tui/desktop-launch.ts'
import { App } from '@/tui/app.tsx'
import { buildThemeRegistry } from '@/tui/theme/resolve.ts'
import { systemThemeForMode } from '@/tui/theme/theme.ts'
import { readClipboardImage } from '@/tui/clipboard-image.ts'
import type { PendingImage } from '@/state/types.ts'
import type { MuteOption } from '@/state/mute.ts'
import { createDemoGateway } from '@/tui/demo.ts'
import { demoScenario, runDemoScenario } from '@/tui/demo-scenarios.ts'
import type { Gateway } from '@/tui/runtime.ts'
import { createStore } from '@/state/store.ts'
import { initialState } from '@/state/types.ts'
import { selectSelectedMessage, selectSendTarget, selectTotalUnread } from '@/state/selectors.ts'
import { createStatusWriter } from '@/tui/terminal-status.ts'
import { attachPersistence, openUiStore } from '@/store/index.ts'
import { startWatch, type WatchHandle } from '@/beeper/watch.ts'
import {
  applyWatchEvent,
  bootstrap,
  loadOlderMessages,
  archiveChat,
  expireMutes,
  muteChat,
  sendReaction,
  openAttachment,
  playVideo,
  playVideoLink,
  openLink,
  openChat,
  resyncAfterReconnect,
  retrySend,
  runMessageSearch,
  saveAttachment,
  submitEdit,
  submitSend,
  watchStatusToConnection,
} from '@/tui/runtime.ts'
import { readClipboardText, writeClipboardText, type PasteResult } from '@/tui/clipboard-text.ts'
import { openFile, openUrl, runNotifier, saveToDownloads } from '@/tui/os-open.ts'
import { GifAnimator } from '@/tui/gif-animator.ts'
import { extractFrames } from '@/tui/gif-frames.ts'
import { viewerGeometry } from '@/tui/components/ImageViewer.tsx'
import { createPosterSource, extractPoster } from '@/tui/video-poster.ts'
import { toLocalPath } from '@/tui/os-open.ts'
import { createVideoPlayer, isPlaying } from '@/tui/video-play.ts'
import { buildNotifyArgs, shouldNotify } from '@/tui/notify.ts'
import { isGifAttachment, setReadReceiptGlyph } from '@/state/message-format.ts'
import { firstPreviewAttachment } from '@/state/reactions.ts'
import { applyKeymapOverrides, KEYMAP } from '@/tui/keymap.ts'

/**
 * Boot the TUI: build the adapter from config + credential store, create the
 * store, mount the app, then kick off the async connect sequence. The app
 * renders a `connecting` state immediately and updates as data arrives — or
 * shows a named degraded state if Beeper is unreachable. Loaded lazily so the
 * `status`/`doctor` CLI never pulls in the native renderer.
 */
export async function launch(
  options: { demo?: boolean; demoScenario?: string } = {}
): Promise<void> {
  const demo = options.demo ?? false
  const scenario = demo ? demoScenario(options.demoScenario) : null
  const {
    endpoint,
    notify,
    keymap: keymapOverrides,
    theme,
    readReceipt,
    configPath,
  } = resolveConfig()
  // Resolve the active theme: built-ins plus any user themes in the config dir's
  // `themes/` folder. A missing folder is fine (built-ins only); a malformed
  // theme file throws with a clear message rather than being silently ignored.
  const themesDir = join(dirname(configPath), 'themes')
  const themeRegistry = buildThemeRegistry({
    listThemeFiles: () => {
      try {
        return readdirSync(themesDir)
      } catch {
        return []
      }
    },
    readThemeFile: (file) => {
      try {
        return readFileSync(join(themesDir, file), 'utf8')
      } catch {
        return undefined
      }
    },
  })
  // Demo mode (`--demo`): the real TUI against a synthetic gateway — no auth, no
  // network. Everything else (theme, keymap, render) is identical.
  let token: string | undefined
  let gateway: Gateway
  if (demo) {
    gateway = createDemoGateway()
  } else {
    // Resolve the token: an explicit env/legacy token wins; otherwise a stored
    // OAuth session (from `beeptui login`), refreshed if expired. Needs the
    // endpoint's OAuth metadata, so it reads `/v1/info` via a pre-auth adapter.
    const preAuth = new BeeperAdapter({ endpoint })
    // Cold start: a local endpoint that isn't answering means Desktop isn't running — start it.
    if (isLocalEndpoint(endpoint)) {
      await ensureDesktopRunning({
        probe: () =>
          preAuth.getInfo().then(
            () => true,
            () => false
          ),
        start: startBeeperDesktop,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        onLaunching: () => console.error('Beeper Desktop is not running, starting it...'),
      })
    }
    token = await resolveActiveToken({
      getInfo: () => preAuth.getInfo(),
      http: { fetch, nowMs: Date.now() },
    })
    gateway = new BeeperAdapter({ endpoint, accessToken: token })
  }
  // A bad rebind (unknown command / empty keys) is fatal with a clear message —
  // better than silently ignoring the user's config.
  if (readReceipt !== null) setReadReceiptGlyph(readReceipt)
  const keymap = keymapOverrides === null ? KEYMAP : applyKeymapOverrides(keymapOverrides)
  const store = createStore(
    theme === null
      ? initialState
      : {
          ...initialState,
          ...(theme.density !== undefined ? { density: theme.density } : {}),
          ...(theme.name !== undefined ? { themeName: theme.name } : {}),
        }
  )

  // Hydrate persisted UI state (drafts, cached inbox, last-view) before the live
  // bootstrap runs, and write it through as it changes. Skipped in demo mode so
  // the synthetic data never overwrites the user's real cached inbox/drafts.
  const persistence = demo ? null : attachPersistence(openUiStore(), store)

  // Surface the unread count in the terminal / tmux window name. Skipped in demo
  // so the demo's fake counts don't touch the user's window title.
  const statusWriter = demo ? null : createStatusWriter()
  if (statusWriter !== null) {
    store.subscribe(() => statusWriter.update(selectTotalUnread(store.getState())))
    statusWriter.update(selectTotalUnread(store.getState()))
  }

  // Inline image thumbnails: downloads ride the same adapter as o/s.
  // On a capable terminal (kitty, Ghostty, WezTerm) they are sent as real pixels instead.
  let rendererRef: CliRenderer | null = null
  // Inside tmux, ask it once whether passthrough is on and what terminal is outside.
  const tmuxHost = process.env.TMUX !== undefined ? queryTmuxHost() : null
  const kitty = new KittyImages({
    enabled: () =>
      rendererRef !== null && shouldUseKittyImages(process.env, rendererRef.capabilities, tmuxHost),
    ...(process.env.TMUX !== undefined ? { wrap: wrapForTmux } : {}),
    metrics: () => {
      const r = rendererRef
      if (r === null || r.resolution === null) return null
      return {
        pixelWidth: r.resolution.width,
        pixelHeight: r.resolution.height,
        cols: r.terminalWidth,
        rows: r.terminalHeight,
      }
    },
    // `writeOut` is the renderer's own ordered output path (it is not in the public typings).
    write: (data) =>
      (rendererRef as unknown as { writeOut(d: string): boolean } | null)?.writeOut(data),
  })
  const previewCache = new ImagePreviewCache({
    download: (id) => gateway.downloadAttachment(id),
    run: workerRunner,
    kitty,
    convert: (path) => extractPoster(toLocalPath(path)),
    poster: createPosterSource({
      download: (id) => gateway.downloadAttachment(id),
      inUse: isPlaying,
    }),
  })

  // The viewer's GIF animates by replaying frames under its image id (see gif-animator.ts).
  const animator = new GifAnimator({
    download: (id) => gateway.downloadAttachment(id),
    frames: extractFrames,
    run: workerRunner,
    kitty,
    shown: (t) => {
      const entry = previewCache.get(t.attachmentId, t.cols, t.rows, true, false)
      return entry.status === 'ready' && entry.kitty !== undefined ? { id: entry.kitty.id } : null
    },
  })
  const syncAnimation = () => {
    const r = rendererRef
    const state = store.getState()
    const shown =
      r !== null && state.overlay === 'imageViewer'
        ? firstPreviewAttachment(selectSelectedMessage(state))
        : null
    if (r === null || shown === null || !isGifAttachment(shown) || !kitty.enabled) {
      animator.sync(null)
      return
    }
    const { blockCols, blockRows } = viewerGeometry(r.terminalWidth, r.terminalHeight)
    animator.sync({ attachmentId: shown.id, cols: blockCols, rows: blockRows })
  }
  store.subscribe(syncAnimation)
  previewCache.subscribe(syncAnimation)

  let watch: WatchHandle | null = null
  // Every exit path (q, Ctrl+C, SIGINT/SIGTERM) ends in `renderer.destroy()`, which then runs
  // this. Cleanup must live here: Ctrl+C only destroys the renderer, so anything left running
  // (the watch socket's reconnect timers) would keep the process alive after the UI is gone.
  let cleanedUp = false
  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    persistence?.flush() // save the last debounce window before exiting
    rendererRef = null // no more image writes once the renderer is going away
    statusWriter?.restore() // hand the tmux window name back before exiting
    watch?.close()
    process.exit(0)
  }
  const renderer = await createCliRenderer({ onDestroy: cleanup, exitOnCtrlC: false })
  rendererRef = renderer
  // The terminal's capability reply can land after the first thumbnails were made as cells;
  // when that flips the answer, rebuild them as real pixels.
  let kittyWas = kitty.enabled
  renderer.on('capabilities', () => {
    const now = kitty.enabled
    if (now === kittyWas) return
    kittyWas = now
    previewCache.invalidate()
  })
  // Resolve the `system` theme against the terminal's light/dark mode (OpenTUI
  // owns the OSC query). Done before the first render so the initial paint is
  // already correct; a timeout/failure keeps the dark fallback. Runtime cycling
  // to `system` then uses the detected variant too (same registry Map).
  try {
    const mode = await renderer.waitForThemeMode(200)
    themeRegistry.set('system', systemThemeForMode(mode))
  } catch {
    themeRegistry.set('system', systemThemeForMode(null))
  }
  const onQuit = () => {
    renderer.destroy()
  }
  const onRefresh = () => {
    // Reload the open chat's newest page too, not just the inbox rows.
    void resyncAfterReconnect(gateway, store.dispatch, store.getState().selectedChatId)
  }
  const onOpenChat = (chatId: string) => {
    void openChat(gateway, store.dispatch, chatId, store.getState)
  }
  const onLoadOlder = (chatId: string, cursor: string) => {
    void loadOlderMessages(gateway, store.dispatch, chatId, cursor)
  }
  // Images of in-flight/failed sends, so a retry re-attaches them. Memory only.
  const sentImages = new Map<string, PendingImage>()
  const onSend = (chatId: string, text: string, replyToId?: string) => {
    const clientId = crypto.randomUUID()
    const image = store.getState().pendingImages[chatId]
    if (image !== undefined) sentImages.set(clientId, image)
    const target = selectSendTarget(store.getState(), chatId)
    void submitSend(gateway, store.dispatch, {
      chatId,
      clientId,
      ...(target !== null ? { targetChatId: target.chatId } : {}),
      text,
      timestamp: new Date().toISOString(),
      ...(replyToId !== undefined ? { replyToId } : {}),
      ...(image !== undefined ? { image } : {}),
    })
  }
  const onPasteImage = async (chatId: string): Promise<PasteResult> => {
    const hasImage = store.getState().pendingImages[chatId] !== undefined
    const result = await readClipboardImage()
    if (!result.ok) {
      // No image: plain text on the clipboard pastes as text instead.
      const text = await readClipboardText()
      if (text !== null) return { text }
      return result.reason
    }
    if (hasImage) return 'Only one image per message'
    store.dispatch({ type: 'image/attached', chatId, image: result.image })
    return null
  }
  const onRetry = (chatId: string, clientId: string, text: string) => {
    const image = sentImages.get(clientId)
    const target = selectSendTarget(store.getState(), chatId)
    void retrySend(gateway, store.dispatch, {
      chatId,
      clientId,
      ...(target !== null ? { targetChatId: target.chatId } : {}),
      text,
      ...(image !== undefined ? { image } : {}),
      timestamp: new Date().toISOString(),
    })
  }
  const onSearchMessages = (query: string, scopeChatId: string | null) => {
    void runMessageSearch(gateway, store.dispatch, store.getState, query, scopeChatId)
  }
  const onArchiveChat = (chatId: string) => {
    void archiveChat(gateway, store.dispatch, store.getState, chatId)
  }
  const onMuteChat = (chatId: string, option: MuteOption) => {
    void muteChat(gateway, store.dispatch, store.getState, chatId, option, Date.now())
  }
  const onOpenAttachment = () => {
    void openAttachment(gateway, store.dispatch, store.getState, openFile, openUrl)
  }
  // mpv draws frames through the kitty graphics protocol and needs the terminal to itself, so
  // the TUI steps aside while it plays. The images the terminal held are rebuilt afterwards.
  const playInTerminal = createVideoPlayer(
    async (work) => {
      renderer.suspend()
      try {
        return await work()
      } finally {
        renderer.resume()
        previewCache.invalidate()
      }
    },
    undefined,
    {
      // Inside tmux mpv's kitty output needs wrapping; only offered when the previews work too.
      tmuxKitty: () => {
        const r = renderer.resolution
        if (!kitty.enabled || r === null) return null
        return {
          cols: renderer.terminalWidth,
          rows: renderer.terminalHeight,
          pixelWidth: r.width,
          pixelHeight: r.height,
        }
      },
    }
  )
  const onPlayVideo = () => {
    void playVideo(gateway, store.dispatch, store.getState, playInTerminal)
  }
  const onPlayVideoLink = (url: string) => {
    void playVideoLink(store.dispatch, url, playInTerminal)
  }
  const onOpenLink = (url: string) => {
    void openLink(store.dispatch, url, openUrl)
  }
  const onSaveAttachment = () => {
    void saveAttachment(gateway, store.dispatch, store.getState, saveToDownloads)
  }
  const onReact = (chatId: string, messageId: string, reactionKey: string) => {
    void sendReaction(gateway, store.dispatch, store.getState, chatId, messageId, reactionKey)
  }

  const onEditMessage = (chatId: string, messageId: string, text: string) => {
    void submitEdit(gateway, store.dispatch, chatId, messageId, text)
  }

  const onYank = (text: string) => {
    void writeClipboardText(text).then((result) =>
      store.dispatch({
        type: 'notice/shown',
        message: result.ok ? 'Copied message text' : result.reason,
      })
    )
  }

  createRoot(renderer).render(
    createElement(App, {
      store,
      previewCache,
      onQuit,
      onToggleConsole: () => renderer.console.toggle(),
      onRefresh,
      onOpenChat,
      onLoadOlder,
      onSend,
      onPasteImage,
      onRetry,
      onSearchMessages,
      onArchiveChat,
      onMuteChat,
      onOpenAttachment,
      onPlayVideo,
      onPlayVideoLink,
      onOpenLink,
      onSaveAttachment,
      onReact,
      onEditMessage,
      onYank,
      keymap,
      themeRegistry,
      ...(theme !== null ? { networkColors: theme.networkColors } : {}),
    })
  )

  // Fire-and-forget: bootstrap dispatches into the store, which re-renders the app.
  let bootstrapLoaded = false
  let bootstrapDone = false
  void bootstrap(gateway, store.dispatch).then((loaded) => {
    bootstrapLoaded = loaded
    bootstrapDone = true
    // Lift any timed mutes that lapsed (e.g. while beeptui was closed), then keep checking.
    const lift = () => void expireMutes(gateway, store.dispatch, store.getState, Date.now())
    lift()
    setInterval(lift, 30_000).unref()
    // Demo mode opens the scenario's chat on first paint so the center pane
    // isn't empty in screenshots, then loops the scripted cycle — events flow
    // through the reducer exactly like watch events. (No watch socket runs in
    // demo — token is undefined.)
    if (scenario !== null) {
      void openChat(gateway, store.dispatch, scenario.openChatId, store.getState).then(() => {
        runDemoScenario(scenario, store.dispatch)
      })
    }
  })

  // Live updates: subscribe to the watch socket. On each (re)connect after the
  // first, resync to close the gap. No token → no watch (reads/writes 401 anyway).
  if (token !== undefined) {
    let connectedBefore = false
    watch = startWatch({
      endpoint,
      accessToken: token,
      onEvent: (event) => {
        void applyWatchEvent(gateway, store.dispatch, event)
        // Notification hook: fire the configured command for inbound messages in
        // chats you're not currently reading. Redacted payload only (invariant 6).
        if (notify !== null && event.kind === 'messages') {
          const state = store.getState()
          for (const message of event.messages) {
            const chat = state.chats[message.chatId]
            if (!shouldNotify(message, state.selectedChatId, chat?.isMuted === true)) continue
            const network = chat?.network ?? 'a chat'
            runNotifier(buildNotifyArgs(notify, network))
          }
        }
      },
      onStatus: (status) => {
        const connection = watchStatusToConnection(status)
        if (connection !== null) store.dispatch({ type: 'connection/changed', state: connection })
        if (status === 'connected') {
          if (bootstrapDone && !bootstrapLoaded) {
            // The initial load failed (Beeper came up late): redo it, otherwise the inbox
            // would sit empty under a "connected" banner.
            void bootstrap(gateway, store.dispatch).then((loaded) => {
              bootstrapLoaded = loaded
            })
          } else if (connectedBefore) {
            void resyncAfterReconnect(gateway, store.dispatch, store.getState().selectedChatId)
          }
          connectedBefore = true
        }
      },
    })
  }
}
