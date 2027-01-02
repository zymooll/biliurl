import { createMonetController } from './core/monet.js';
import { replayMotion } from './core/motion.js';
import { morphIcon, pulseIcon } from './core/icon-motion.js';

const themes = { auto: ['跟随系统', 'monitor'], light: ['浅色', 'sun'], dark: ['深色', 'moon'] };

// Shell controls are stable for the lifetime of this mount. Keep only the latest
// disposer for each channel, including when a room update repeats the same icon.
function bindIconMotion(signal) {
    const morphs = new Map();
    const pulses = new Map();
    signal?.addEventListener('abort', () => {
        for (const stops of [morphs, pulses]) {
            for (const stop of stops.values()) stop();
            stops.clear();
        }
    }, { once: true });
    return {
        morph(button, icon, preset) {
            morphs.set(button, morphIcon(button, icon, { preset, instant: !morphs.has(button) }));
        },
        pulse(button, kind) {
            pulses.set(button, pulseIcon(button, kind));
        }
    };
}

export function readAppearance(storage) {
    const theme = storage.get('theme');
    return { theme: Object.hasOwn(themes, theme) ? theme : 'auto' };
}

export function bindAppearance(root, storage, signal, update) {
    const doc = root.ownerDocument || root;
    const button = root.querySelector(action('theme')) ?? root.querySelector('[data-slot="theme-switch"]');
    const { morph } = bindIconMotion(signal);
    function sync() {
        const { theme } = readAppearance(storage);
        doc.documentElement.dataset.theme = theme;
        const [label, icon] = themes[theme];
        morph(button, icon, 'theme');
        button.title = '主题为' + label + '，点击切换';
        button.setAttribute('aria-label', button.title);
        update?.({ theme });
    }
    button.addEventListener('click', () => {
        const { theme } = readAppearance(storage);
        storage.set('theme', { auto: 'light', light: 'dark', dark: 'auto' }[theme]);
        sync();
    }, { signal });
    doc.defaultView.addEventListener('storage', event => {
        if (event.key === 'theme' || event.key === null) sync();
    }, { signal });
    sync();
}

const modes = [['arrow-right', '顺序播放'], ['repeat', '列表循环'], ['repeat-1', '单曲循环'], ['shuffle', '随机播放']];
const connections = { connected: '已连接', waiting: '待连接', offline: '已离线', 'claim-expired': '认领过期' };
const syncLabels = { idle: '尚未同步', syncing: '同步中', stale: '同步中断，显示上次数据', retrying: '正在重试同步', error: '同步失败' };
const action = name => '[data-shell-action="' + name + '"]';
const show = (node, visible) => { node.hidden = node.inert = !visible; };
const focus = node => node?.focus({ preventScroll: true });

function emptySearch(requestId) {
    return {
        source: 'all', filter: 'all', query: '', page: 1, state: 'idle', resultType: null,
        items: [], ncmItems: [], biliItems: [], playlist: null, biliVideo: null,
        total: 0, hasMore: false, error: null, requestId
    };
}

function bindSearch({ form, store, bus, sourceRegistry, signal, reveal, listen, pulse }) {
    const input = form.querySelector('[data-slot="search-input"]');
    const clearButton = form.querySelector(action('search-clear'));
    const submitButton = form.querySelector(action('search-submit'));
    const state = () => store.get('search');
    const patch = values => store.update('search', s => ({ ...s, ...values }));
    let idleTimer, controller, clearFade, composing = false;

    // Reserve the trailing button's space even while it is inert and transparent.
    clearButton.style.opacity = '0';
    clearButton.removeAttribute('hidden');
    clearButton.dataset.visible = 'false';
    clearButton.inert = true;
    function syncClearButton() {
        const visible = Boolean(input.value);
        if (clearButton.dataset.visible === String(visible)) return;
        const from = clearButton.ownerDocument.defaultView.getComputedStyle(clearButton).opacity;
        clearFade?.cancel();
        clearButton.dataset.visible = String(visible);
        clearButton.inert = !visible;
        clearButton.style.opacity = visible ? '' : '0';
        clearFade = clearButton.animate?.([{ opacity: from }, { opacity: Number(visible) }], {
            duration: visible ? 180 : 140, easing: 'cubic-bezier(.2,0,.2,1)'
        });
        if (visible) pulse(clearButton);
    }
    function render(s) {
        form.setAttribute('aria-busy', String(s.state === 'loading'));
        syncClearButton();
    }
    function cancel() {
        clearTimeout(idleTimer);
        controller?.abort();
    }
    function reset() {
        cancel();
        store.update('search', emptySearch(state().requestId + 1));
    }
    function clear(options) {
        composing = false;
        input.value = '';
        reset();
        if (options?.focus !== false) {
            reveal(true);
            focus(input);
        }
    }
    // The request belongs to the shell, so reloading a results renderer cannot cancel it.
    async function resolve(query, page, requestId) {
        const local = controller = new AbortController();
        const current = () => !local.signal.aborted && !signal.aborted && requestId === state().requestId;
        try {
            const result = await sourceRegistry.searchAll(query, { page, pageSize: 10, signal: local.signal });
            if (!current()) return;
            if (!result.ok) throw result.error;
            const model = result.value;
            const playlist = model.kind === 'collection' ? model : null;
            const biliVideo = model.kind === 'video' ? model : null;
            const items = model.items ?? model.children ?? [model];
            const resultType = model.kind === 'aggregated' ? 'aggregated' :
                playlist ? 'ncm_playlist' : biliVideo ? 'bili_info' : 'ncm';
            patch({ source: result.source, resultType, items, playlist, biliVideo,
                ncmItems: model.ncmItems ?? [], biliItems: model.biliItems ?? [],
                total: items.length, hasMore: !!model.hasNext,
                state: items.length ? 'ready' : 'empty' });
        } catch (error) {
            if (current()) patch({ state: 'error', error: error?.message || '搜索失败' });
        }
    }
    function submit({ query: draft = input.value, page = 1 } = {}) {
        if (composing || typeof draft !== 'string' || !Number.isInteger(page) || page < 1) return;
        if (input.value !== draft) {
            input.value = draft;
            syncClearButton();
        }
        const query = draft.trim();
        if (!query) {
            clearTimeout(idleTimer);
            if (state().state !== 'idle') {
                reset();
                reveal(false);
            }
            return;
        }
        cancel();
        reveal(false);
        const filter = query === state().query ? state().filter : 'all';
        const requestId = state().requestId + 1;
        store.update('search', { ...emptySearch(requestId), filter, query, page, state: 'loading' });
        return resolve(query, page, requestId);
    }
    // Keep the draft in the input. Only a committed search replaces the current results.
    function draftChanged(event) {
        syncClearButton();
        clearTimeout(idleTimer);
        if (composing || event.isComposing) return;
        if (!input.value.trim()) return submit();
        idleTimer = setTimeout(() => {
            const { query, state: status } = state();
            if (input.value.trim() === query && ['ready', 'empty', 'loading'].includes(status)) return;
            submit();
        }, 5000);
    }
    function focusSearch() {
        reveal(true);
        focus(input);
        input.select();
    }
    // Normalize the bootstrap slice before the search feature subscribes.
    store.update('search', emptySearch(state().requestId));
    listen(form, 'submit', event => {
        event.preventDefault();
        if (composing) return;
        pulse(submitButton);
        return submit();
    });
    listen(input, 'compositionstart', () => {
        composing = true;
        clearTimeout(idleTimer);
    });
    listen(input, 'compositionend', event => { composing = false; draftChanged(event); });
    listen(input, 'input', draftChanged);
    listen(input, 'keydown', event => {
        if (event.key === 'Enter' && (composing || event.isComposing)) event.preventDefault();
    });
    listen(clearButton, 'click', clear);
    signal.addEventListener('abort', () => {
        clearFade?.cancel();
        cancel();
    }, { once: true });
    bus.on('search:focus', focusSearch, { signal });
    bus.on('search:submit', payload => submit(payload), { signal });
    bus.on('search:clear', clear, { signal });
    store.subscribe('search', s => s, render, { signal, immediate: true });
    return { focusSearch };
}

function splitTrackTitle(raw) {
    const full = String(raw ?? '');
    const text = full.trim();
    const single = { full, main: text, sub: '' };
    const pairs = { '（': '）', '(': ')', '《': '》' };
    const stack = [];
    const starts = new Map();
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (pairs[ch]) stack.push(i);
        else if ('）)》'.includes(ch)) {
            const start = stack.pop();
            if (start === undefined || pairs[text[start]] !== ch) return single;
            starts.set(i, start);
        }
    }
    if (stack.length) return single;
    let left = 0, right = text.length - 1;
    if (text[left] === '《' && starts.get(right) === left) { left++; right--; }
    const notes = [];
    while (right >= left) {
        if (/\s/.test(text[right])) { right--; continue; }
        if (!'）)'.includes(text[right])) break;
        const start = starts.get(right);
        const note = text.slice(start + 1, right).trim();
        if (!note) return single;
        notes.push(note);
        right = start - 1;
    }
    const main = text.slice(left, right + 1).trim();
    if (!main) return single;
    if (notes.length) return { full, main, sub: notes.reverse().join(' · ') };
    const match = /^([^《（(]+?)\s+(?:-|—|–|\||｜)\s+(.+)$/.exec(main);
    return match ? { full, main: match[1].trim(), sub: match[2].trim() } : single;
}

function monetCandidates(room, song, displayUrl) {
    if (!song) return [];
    const list = [];
    if (displayUrl?.startsWith('data:')) list.push(displayUrl);
    if (Number.isInteger(room?.cover_slot) && room.cover_slot >= 0) {
        const tag = song.bvid || song.song_id || room.current_index;
        list.push('/vrc/g/c/' + room.cover_slot + '?v=' + encodeURIComponent(tag));
    }
    if (song.source !== 'bili' && Number(song.song_id) > 0) {
        list.push('/play/vrc/cover?id=' + encodeURIComponent(song.song_id));
    }
    return list;
}

function bindPlayer({ app, bar, store, api, queueCommands, signal, listen, morph, pulse }) {
    const doc = bar.ownerDocument || document;
    const monet = createMonetController({ doc, signal });
    const img = bar.querySelector('.player-bar__cover img');
    const titleField = bar.querySelector('[data-track-title]');
    const metaField = bar.querySelector('[data-track-meta]');
    const statusField = bar.querySelector('.player-bar__status');
    const sourceBadge = bar.querySelector('[data-kind="source"]');
    const toggle = bar.querySelector(action('panel-queue'));
    const coverIcon = bar.querySelector('.player-bar__cover svg');
    let primaryPending = false;

    async function togglePrimary(event) {
        if (primaryPending || signal.aborted) return;
        const { status, snapshot: room } = store.get('room');
        if (status !== 'active' || !room?.queue.length) return;
        const command = room.current_index < 0 || room.is_paused ? 'play' : 'pause';
        primaryPending = true;
        try {
            event.currentTarget.disabled = true;
            await queueCommands.control(command, { signal });
        } finally {
            primaryPending = false;
            if (!signal.aborted) render(store.get('room'));
        }
    }

    const commands = {
        'player-prev': () => queueCommands.control('prev', { signal }),
        'player-next': () => queueCommands.control('next', { signal }),
        'player-shuffle': () => queueCommands.control('shuffle', { signal }),
        'player-mode': () => queueCommands.cyclePlayMode({ signal }),
        'player-clear': () => queueCommands.clearQueue({ signal }),
        'player-primary': togglePrimary
    };
    const feedback = {
        'player-prev': 'nudge-left',
        'player-next': 'nudge-right',
        'player-shuffle': 'shuffle',
        'player-clear': 'trash'
    };
    const buttons = bar.querySelectorAll('[data-shell-action^="player-"]');
    for (const button of buttons) {
        const name = button.dataset.shellAction;
        listen(button, 'click', event => {
            if (feedback[name]) pulse(button, feedback[name]);
            return commands[name](event);
        });
    }
    function showCoverIcon() {
        if (img.hidden) return;
        img.hidden = true;
        pulse(coverIcon);
    }
    listen(img, 'error', showCoverIcon);

    function render(roomState) {
        const { status, snapshot: room, sync, connection } = roomState;
        const active = status === 'active' && !!room;
        const count = room?.queue.length ?? 0;
        const song = room?.queue[room.current_index];
        const src = song?.source || (song?.bvid ? 'bili' : 'ncm');
        const paused = !!song && Boolean(room?.is_paused);
        const activePlaying = !!song && !paused;
        const title = song ? song.title || song.bvid || '歌曲 ' + song.song_id :
            !room ? '尚未创建房间' : count ? '暂无播放' : '队列为空';
        const meta = song ? song.artist || '' :
            count ? '选择队列中的曲目开始播放' : '搜索歌曲或粘贴链接点歌';
        const playing = active && activePlaying && connection === 'connected' && sync === 'synced';
        const seconds = Math.floor(song?.duration_ms / 1000);
        const duration = seconds > 0 ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '';
        const syncDetail = paused ? '已暂停' : 'VRChat 已同步';
        const detail = sync === 'synced' ? (connection === 'connected' ? syncDetail : connections[connection]) : syncLabels[sync];
        const position = song ? '第 ' + (room.current_index + 1) + ' / ' + count + ' 首' : count ? '共 ' + count + ' 首' : title;
        const line = room ? [position, duration, detail].filter(Boolean).join(' · ') :
            status === 'restoring' ? '正在恢复房间' : status === 'expired' ? '房间已过期' : title;
        const url = song && api.media.coverUrl(song.song_id, { picUrl: song.pic_url, source: src, size: '160y160' });

        if (!url) {
            img.removeAttribute('src');
            showCoverIcon();
        } else if (img.getAttribute('src') !== url) {
            img.src = url;
            img.hidden = false;
            replayMotion(img, 'entering');
        }
        const monetKey = song ? [src, song.bvid || song.song_id || room.current_index, room.cover_slot ?? -1, url || ''].join(':') : '';
        monet.update({ key: monetKey, candidates: monetCandidates(room, song, url) });

        if (titleField.title !== title) {
            titleField.title = title;
            titleField.textContent = splitTrackTitle(title).main;
        }
        if (metaField.textContent !== meta) metaField.title = metaField.textContent = meta;
        if (statusField.textContent !== line) statusField.title = statusField.textContent = line;
        sourceBadge.hidden = !song;
        sourceBadge.dataset.source = src;
        sourceBadge.textContent = src === 'bili' ? 'B站' : src === 'ncm_mv' ? '网易云 MV' : '网易云';
        bar.dataset.playing = String(playing);
        bar.dataset.paused = String(paused);
        if (app) app.dataset.paused = String(paused);
        bar.querySelector('[data-player-count]').textContent = count;
        toggle.setAttribute('aria-label', '同步队列（' + count + '）');
        for (const button of buttons) {
            const name = button.dataset.shellAction;
            button.disabled = !active || (name !== 'player-mode' && count === 0) ||
                (name === 'player-shuffle' && count < 2) || (name === 'player-primary' && primaryPending);
            if (name === 'player-mode') {
                const index = String(room?.play_mode ?? 1);
                const [icon, text] = modes[index];
                morph(button, icon, 'mode');
                if (button.dataset.playMode !== index) {
                    button.dataset.playMode = index;
                    button.title = text + '，切换播放模式';
                    button.setAttribute('aria-label', button.title);
                }
            } else if (name === 'player-primary') {
                button.classList.toggle('is-playing', activePlaying);
                button.setAttribute('aria-pressed', String(paused));
                button.title = activePlaying ? '暂停' : paused ? '继续播放' : '播放';
                button.setAttribute('aria-label', button.title);
                morph(button, activePlaying ? 'pause' : 'play', 'play-pause');
            }
        }
    }
    store.subscribe('room', s => s, render, { signal, immediate: true });
}

export function createShell({ root, store, storage, api, overlays, bus, sourceRegistry, queueCommands }) {
    const doc = root.ownerDocument || root;
    const view = doc.defaultView;
    const owner = new AbortController();
    const { signal } = owner;
    const slot = name => root.querySelector('[data-slot="' + name + '"]');
    const app = root.matches?.('[data-slot="app"]') ? root : slot('app');
    const top = slot('top-bar');
    const form = slot('global-search');
    const library = slot('library-pane');
    const main = slot('main-stage');
    const panel = slot('playback-pane');
    const bar = slot('player-bar');
    const scrim = slot('drawer-scrim');
    const searchButton = top.querySelector(action('search-open'));
    const libraryButton = top.querySelector(action('library-toggle'));
    const queueButton = bar.querySelector(action('panel-queue'));
    const modeButtons = top.querySelectorAll('[data-mode]');
    const { morph, pulse } = bindIconMotion(signal);
    const mobile = view.matchMedia('(width < 720px)');
    const desktop = view.matchMedia('(width >= 1100px)');
    const state = () => store.get('shell');
    const patch = values => {
        if (Object.keys(values).some(key => state()[key] !== values[key])) store.update('shell', s => ({ ...s, ...values }));
    };
    const listen = (node, type, fn) => node.addEventListener(type, event => {
        const report = error => { if (!signal.aborted) overlays.toast.show(error.message, 'error', { signal }); };
        try { Promise.resolve(fn(event)).catch(report); }
        catch (error) { report(error); }
    }, { signal });
    let search;
    let desktopSection = 'queue';

    function scrollPageToTop() {
        // The room feature can replace its own scroller on reload.
        const room = state().mode === 'room';
        const page = slot(room ? 'room-page' : 'admin-page');
        const scroller = room
            ? page.querySelector('.stage__body') ?? page.querySelector('.pane-scroll') ?? page
            : page;
        scroller.scrollTop = 0;
    }

    function resize() {
        const viewport = desktop.matches ? 'desktop' : mobile.matches ? 'mobile' : 'medium';
        const previous = state();
        if (previous.viewport === 'desktop' && viewport !== 'desktop') desktopSection = previous.activeSection;
        const restore = panel.contains(doc.activeElement) || library.contains(doc.activeElement);
        patch({ viewport, activeSection: desktop.matches ? desktopSection : 'discover',
            libraryOpen: false, searchOpen: mobile.matches && form.contains(doc.activeElement) });
        if (restore && !desktop.matches) focus(main);
    }
    function closePanel() {
        const restore = panel.contains(doc.activeElement);
        patch({ activeSection: 'discover' });
        if (restore) focus(queueButton);
    }
    function openPanel() {
        patch({ activeSection: 'queue', libraryOpen: false, searchOpen: false });
        if (!desktop.matches) focus(panel);
    }
    function openLibrary() {
        if (!desktop.matches) {
            patch({ libraryOpen: true, activeSection: 'discover', searchOpen: false });
        }
        focus(library);
    }
    function closeLibrary() {
        patch({ libraryOpen: false });
        focus(libraryButton);
    }
    function setMode(mode) {
        const fromDrawer = !desktop.matches && library.contains(doc.activeElement);
        patch({ mode: mode === 'login' ? 'login' : 'room', libraryOpen: false, searchOpen: false,
            ...(!desktop.matches && { activeSection: 'discover' }) });
        if (fromDrawer) focus(main);
    }
    function jumpToSection(name) {
        if (name === 'discover') {
            setMode('room');
            closePanel();
            focus(main);
        } else if (name === 'queue') openPanel();
    }
    function revealSearch(selecting) {
        patch({ mode: 'room', libraryOpen: false,
            searchOpen: mobile.matches && (selecting || form.contains(doc.activeElement)),
            ...(!desktop.matches && { activeSection: 'discover' }) });
        scrollPageToTop();
    }
    function renderShell(s, previous) {
        const open = s.activeSection === 'queue';
        const drawer = s.viewport !== 'desktop' && (open || s.libraryOpen);
        Object.assign(app.dataset, {
            view: s.mode, panel: open ? s.activeSection : 'closed', libraryOpen: s.libraryOpen,
            searchOpen: s.searchOpen
        });
        if (previous?.mode !== s.mode) {
            for (const [mode, page] of [['room', slot('room-page')], ['login', slot('admin-page')]]) {
                show(page, s.mode === mode);
                if (s.mode === mode) replayMotion(page, 'page-enter');
            }
            scrollPageToTop();
        }
        for (const button of modeButtons) {
            button.setAttribute('aria-current', button.dataset.mode === s.mode ? 'page' : 'false');
        }
        libraryButton.setAttribute('aria-expanded', String(s.libraryOpen));
        libraryButton.title = s.libraryOpen ? '收起房间控制台' : '打开房间控制台';
        libraryButton.setAttribute('aria-label', libraryButton.title);
        queueButton.setAttribute('aria-expanded', String(open));
        queueButton.title = open ? '收起同步队列' : '展开同步队列';
        panel.inert = !open;
        library.inert = s.viewport !== 'desktop' && !s.libraryOpen;
        main.inert = drawer;
        scrim.hidden = !drawer;
        searchButton.setAttribute('aria-expanded', String(s.searchOpen));
        morph(searchButton, s.searchOpen ? 'x' : 'search', 'search');
        searchButton.title = s.searchOpen ? '收起搜索' : '打开搜索';
        searchButton.setAttribute('aria-label', searchButton.title);
    }

    function escape(event) {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        if (slot('overlay-root').querySelector('md-dialog[open], md-menu[open]') ||
            event.composedPath().some(node => node.matches?.('md-dialog, md-menu'))) return;
        const s = state();
        if (s.libraryOpen) closeLibrary();
        else if (s.searchOpen) {
            patch({ searchOpen: false });
            focus(searchButton);
        } else if (s.activeSection === 'queue' && (!desktop.matches || panel.contains(doc.activeElement))) closePanel();
        else return;
        event.preventDefault();
    }
    function mount() {
        resize();
        bindAppearance(root, storage, signal, patch);
        store.subscribe('shell', s => s, renderShell, { signal, immediate: true });
        const locks = top.querySelectorAll('[data-lock]');
        store.subscribe('admin', s => s.status, status => {
            const unlocked = status === 'unlocked';
            for (const button of locks) {
                button.dataset.iconState = unlocked ? 'unlocked' : 'locked';
                morph(button, unlocked ? 'lock-keyhole-open' : 'lock-keyhole', 'lock');
                button.title = unlocked ? '登录管理，已解锁' : '登录管理，未解锁';
            }
        }, { signal, immediate: true });
        search = bindSearch({ form, store, bus, sourceRegistry, signal, reveal: revealSearch, listen, pulse });
        bindPlayer({ app, bar, store, api, queueCommands, signal, listen, morph, pulse });
        for (const button of modeButtons) listen(button, 'click', () => {
            pulse(button);
            if (button.dataset.mode === 'room') {
                jumpToSection('discover');
                bus.emit('search:clear', { focus: false });
                scrollPageToTop();
            } else {
                setMode(state().mode === 'login' ? 'room' : 'login');
            }
        });
        listen(libraryButton, 'click', () => {
            pulse(libraryButton);
            if (state().libraryOpen) closeLibrary();
            else openLibrary();
        });
        listen(queueButton, 'click', () => {
            pulse(queueButton);
            if (state().activeSection === 'queue') closePanel();
            else openPanel();
        });
        listen(searchButton, 'click', () => {
            if (state().searchOpen) patch({ searchOpen: false });
            else search.focusSearch();
        });
        listen(scrim, 'click', () => state().libraryOpen ? closeLibrary() : closePanel());
        listen(doc, 'keydown', escape);
        listen(mobile, 'change', resize);
        listen(desktop, 'change', resize);
        bus.on('panel:open', openPanel, { signal });
        bus.on('panel:close', closePanel, { signal });
        bus.on('library:open', openLibrary, { signal });
    }
    return { mount, setMode, jumpToSection, dispose: () => owner.abort() };
}

// Each disclosure owns its requests, image, clock and polling channel.
// The platform supplies the wire format and the meaning of each status code.
export function createQrDisclosure(ctx, { label, lifetime, generate, check, states, success }) {
    const { root, signal, store } = ctx;
    const section = root.querySelector('.qr-login');
    const trigger = root.querySelector('[data-qr-trigger]');
    const epoch = store.get('admin').epoch;
    section.innerHTML = `<div>
        <div class="qr-login__frame" hidden>
            <img class="qr-login__image" data-slot="qr-image" alt="登录二维码">
        </div>
        <p class="qr-login__status" data-slot="qr-status" role="status"></p>
        <p class="field__hint" data-countdown></p>
        <div class="qr-login__actions button-group">
            <md-filled-tonal-button type="button" data-refresh>刷新二维码</md-filled-tonal-button>
            <md-text-button type="button" data-cancel>取消扫码</md-text-button>
        </div>
    </div>`;
    const frame = section.querySelector('.qr-login__frame');
    const status = section.querySelector('.qr-login__status');
    const countdown = section.querySelector('[data-countdown]');
    const refresh = section.querySelector('[data-refresh]');
    let generation = 0;
    let operation, cancelClock;
    function invalidate() {
        generation++;
        operation?.abort();
        cancelClock?.();
        frame.hidden = true;
        frame.querySelector('img').removeAttribute('src');
        countdown.textContent = '';
    }
    function paint(state, message) {
        section.dataset.qr = state;
        status.textContent = message;
        refresh.disabled = state === 'generating';
    }
    function finish(state, message) {
        invalidate();
        paint(state, message);
    }
    function close() {
        if (section.contains(root.ownerDocument.activeElement)) trigger.focus();
        trigger.setAttribute('aria-expanded', 'false');
        if (trigger.hasAttribute('data-method')) trigger.setAttribute('aria-pressed', 'false');
        section.dataset.open = 'false';
        section.inert = true;
        finish('idle', '');
    }
    async function start() {
        if (signal.aborted || store.get('admin').status !== 'unlocked' || store.get('shell').mode !== 'login') return;
        invalidate();
        const token = generation;
        const current = () => token === generation && !signal.aborted && store.get('admin').epoch === epoch &&
            store.get('admin').status === 'unlocked' && store.get('shell').mode === 'login';
        operation = new AbortController();
        const owner = operation.signal;
        section.inert = false;
        section.dataset.open = 'true';
        trigger.setAttribute('aria-expanded', 'true');
        if (trigger.hasAttribute('data-method')) trigger.setAttribute('aria-pressed', 'true');
        paint('generating', '正在生成二维码…');
        let result;
        try {
            result = await generate(owner);
        } catch (error) {
            if (current()) finish('error', error.message || '二维码生成失败，请重试');
            return;
        }
        if (!current()) return;
        const { key, image } = result;
        if (typeof image !== 'string' || !/^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[a-z0-9+/]+={0,2}$/i.test(image)) {
            finish('error', '未收到有效的二维码图片，请刷新');
            return;
        }
        const previous = frame.querySelector('img');
        const img = previous.cloneNode(false);
        previous.replaceWith(img);
        img.addEventListener('error', ctx.guard('event', () => {
            if (current()) finish('error', '二维码图片加载失败，请刷新');
        }), { signal: owner });
        img.src = image;
        frame.hidden = false;
        const waiting = '请使用' + label + ' APP 扫码登录';
        paint('waiting', waiting);
        const deadline = Date.now() + lifetime;
        const tick = () => {
            if (!current()) return false;
            const left = Math.ceil((deadline - Date.now()) / 1000);
            if (left <= 0) {
                finish('timeout', '二维码已超时，请刷新');
                return false;
            }
            countdown.textContent = left + ' 秒后超时';
            return true;
        };
        tick();
        cancelClock = ctx.interval(tick, 1000);
        ctx.poller.register(ctx.id + ':qr', {
            signal: owner, intervalMs: 2000, immediate: false, visibility: true, backoff: 1,
            task: ctx.guard('timer', async ({ signal: requestSignal }) => {
                if (!tick()) return;
                let data;
                try {
                    data = await check(key, { signal: requestSignal });
                } catch (error) {
                    if (!current() || requestSignal.aborted) return;
                    if (['network', 'timeout'].includes(error.kind)) status.textContent = '连接暂时中断，正在重试…';
                    else finish('error', '扫码状态检查失败，请刷新');
                    return;
                }
                if (!tick() || requestSignal.aborted) return;
                const state = states[data.code];
                if (state === 'success') {
                    finish('success', '扫码确认成功，正在检查账号');
                    const completed = generation;
                    const ok = await success();
                    if (completed === generation && !signal.aborted) {
                        if (ok) paint('success', label + '登录成功');
                        else paint('error', '未能确认登录状态，请刷新账号信息');
                    }
                } else if (state === 'expired') finish(state, '二维码已失效，请刷新');
                else paint(state, state === 'scanned' ? '已扫码，请在手机上确认登录' : waiting);
            })
        });
    }
    ctx.listen(refresh, 'click', start);
    ctx.listen(section.querySelector('[data-cancel]'), 'click', close);
    ctx.onDispose(invalidate);
    close();
    return { start, close, toggle: () => section.dataset.open === 'true' ? close() : start() };
}
