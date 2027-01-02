import { escapeHtml as esc, safeImageUrl } from '../core/dom.js';
import { morphIcon, pulseIcon } from '../core/icon-motion.js';

const icon = (name, slotted = false) => `<svg class="icon" ${slotted ? 'slot="icon" ' : ''}aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
const sources = { all: '全部', ncm: '网易云', playlist: '歌单', bili: 'B站' };
const itemSource = item => item.source === 'bili' || item.bvid ? 'bili' : 'ncm';
const labels = { play_next: '插播', mv_append: 'MV 入队', mv_play_now: '播放 MV' };
const actionIcons = { play_next: 'skip-forward', mv_append: 'plus', mv_play_now: 'video' };
const pressPulses = {
    'clear-recent': 'trash', clear: 'nudge-left', 'retry-hot': 'spin', retry: 'spin',
    prev: 'nudge-left', next: 'nudge-right', 'more-hot': 'nudge-right'
};
const badgeLabels = { unblock: '解灰', vip: 'VIP', mv: 'MV', lossless: '无损' };
const recentKey = 'vrc_recent_tracks';
const recentCard = '.track-card[data-shelf="recent"]';
const show = (node, visible) => { node.hidden = node.inert = !visible; };

// Local to both renderers so a failed feature import cannot take down its sibling.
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

function titleMarkup(value, cls) {
    const { main, sub, full } = splitTrackTitle(value);
    return `<div class="${cls}" title="${esc(full)}"><span class="track-title__main">${esc(main)}</span>${sub ?
        `<span class="track-title__sub">${esc(sub)}</span>` : ''}</div>`;
}

function duration(ms) {
    const seconds = Math.floor(ms / 1000);
    return seconds > 0 ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '';
}

function image(url, video = false) {
    return url ? `<img alt="" loading="lazy" referrerpolicy="no-referrer" src="${esc(url)}">` : icon(video ? 'video' : 'music');
}

function badges(item) {
    if (item.kind === 'page') return `<span class="badge" data-kind="page">P${Number(item.page)}</span>` +
        (item.isDefault ? '<span class="badge">默认分P</span>' : '');
    const source = item.source === 'ncm_mv' ? '网易云 MV' : sources[itemSource(item)];
    return `<span class="badge" data-kind="source">${source}</span>` +
        (item.bili_page > 1 ? `<span class="badge" data-kind="page">P${Number(item.bili_page)}</span>` : '') +
        (item.badges ?? []).filter(key => Object.hasOwn(badgeLabels, key))
            .map(key => `<span class="badge" data-kind="${esc(key)}">${badgeLabels[key]}</span>`).join('');
}

function rowActions(item) {
    const title = esc(item.title || '第 ' + item.page + ' 集');
    return `<div class="media-row__actions">
        <md-icon-button class="media-row__primary" data-action="append" aria-label="加入队列 ${title}" title="加入队列">${icon('plus')}</md-icon-button>
        <md-icon-button class="media-row__play" data-action="play_now" aria-label="立即播放 ${title}" title="立即播放">${icon('play')}</md-icon-button>
        <md-icon-button class="media-row__overflow" data-action="more" aria-label="更多操作 ${title}" title="更多操作" aria-haspopup="menu" aria-expanded="false">${icon('ellipsis')}</md-icon-button>
    </div>`;
}

function row(item, index) {
    const page = item.kind === 'page';
    const video = page || item.kind === 'video';
    return `<li class="media-row${page ? ' episode-row' : ''}" data-index="${index}" data-default="${!!item.isDefault}"
            data-media="${video ? 'video' : 'audio'}" data-motion="stagger">
        <span class="media-row__index" data-numeric>${index + 1}</span>
        <div class="media-row__cover">${page ? icon('video') : image(item.cover, video)}</div>
        <div class="media-row__body">
            ${titleMarkup(item.title || '第 ' + item.page + ' 集', 'media-row__title')}
            ${item.subtitle ? `<div class="media-row__meta">${esc(item.subtitle)}</div>` : ''}
            <div class="media-row__badges">${badges(item)}</div>
        </div>
        <span class="media-row__duration" data-numeric>${duration(item.durationMs)}</span>
        ${rowActions(item)}
    </li>`;
}

function hotRow(item, index) {
    const detail = [item.artist, duration(item.durationMs)].filter(Boolean).join(' · ');
    return `<li class="media-row hot-row" data-shelf="hot" data-index="${index}">
        <span class="media-row__index" data-numeric>${index + 1}</span>
        <div class="media-row__cover">${image(item.cover)}</div>
        <div class="media-row__body">
            <div class="media-row__title" title="${esc(item.title)}">${esc(splitTrackTitle(item.title).main)}</div>
            <div class="media-row__meta">${esc(detail)}</div>
        </div>
        <div class="media-row__badges">${badges(item)}</div>
        ${rowActions(item)}
    </li>`;
}

function hero(s) {
    const model = s.playlist ?? s.biliVideo;
    const video = !!s.biliVideo;
    const kind = video ? 'video' : 'playlist';
    const details = video ? [model.subtitle, duration(model.durationMs), model.children.length + ' 个分P']
        : [model.subtitle, model.trackCount + ' 首', '播放 ' + Number(model.playCount).toLocaleString() + ' 次'];
    const disabled = model.children.length ? '' : 'disabled';
    const play = video ? '立即播放默认分P' : '替换队列并立即播放';
    return `<section class="collection-hero ${kind}-preview" data-kind="${kind}">
        <div class="collection-hero__cover">${image(model.cover, video)}</div>
        <div class="collection-hero__body">
            <p class="collection-hero__eyebrow">${video ? 'B站视频' : '网易云歌单'}</p>
            <h3 class="collection-hero__title" title="${esc(model.title)}">${esc(model.title)}</h3>
            <p class="collection-hero__meta">${esc(details.filter(Boolean).join(' · '))}</p>
            <div class="collection-hero__actions">
                <md-filled-icon-button class="collection-hero__play" data-action="${video ? 'play_now' : 'replace'}"
                    title="${play}" aria-label="${play}" ${disabled}>${icon('play')}</md-filled-icon-button>
                <md-filled-tonal-button data-action="${video ? 'append_all' : 'import'}" ${disabled}>
                    ${icon('plus', true)}${video ? (model.children.length > 1 ? '全部分P加入队列' : '加入队列') : '整单加入队列'}
                </md-filled-tonal-button>
            </div>
        </div>
    </section>`;
}

// Only persist the media fields needed for display and replay. Never store a room or account snapshot.
function recentTrack(item) {
    const source = item.bvid ? 'bili' : item.source === 'ncm_mv' ? 'ncm_mv' : 'ncm';
    const number = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
    const song_id = number(item.song_id ?? item.id);
    const bvid = source === 'bili' ? String(item.bvid).trim() : '';
    const id = source === 'bili' ? bvid : source === 'ncm_mv' ? number(item.mv_id ?? item.id) : song_id;
    if (!id) return null;
    return {
        id, source, song_id, bvid, bili_page: bvid ? number(item.bili_page) || 1 : 0, bili_cid: number(item.bili_cid),
        title: String(item.title || bvid || '歌曲 ' + id), artist: String(item.artist || ''), album: String(item.album || ''),
        cover: safeImageUrl(item.pic_url || item.cover), durationMs: number(item.duration_ms ?? item.durationMs),
        count: number(item.count) || 1, lastAt: number(item.lastAt)
    };
}

const keyOf = item => [item.source, item.id, item.bili_page].join(':');
const rank = items => items.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt).slice(0, 12);

function readRecent(storage) {
    try {
        const entries = JSON.parse(storage.get(recentKey) || '[]');
        if (Array.isArray(entries)) return rank(entries.filter(Boolean).map(recentTrack).filter(Boolean));
    } catch { /* Storage may be unavailable or contain an older format. */ }
    return [];
}

// queue:identity covers Shell quick orders as well as all local commands, once per successful write.
function acceptedTracks({ before, after, cmd, result }) {
    if (!after || !['add', 'importPlaylist'].includes(cmd.kind)) return [];
    const replace = cmd.body.replace || (cmd.kind === 'add' && cmd.body.mode !== 'append' && before.current_index < 0);
    const count = result?.accepted ?? after.queue.length - (replace ? 0 : before.queue.length);
    if (count <= 0 || count > after.queue.length) return [];
    const tail = after.queue.length - count;
    const start = cmd.kind === 'importPlaylist' || cmd.body.mode === 'append' ? tail :
        Math.min(tail, before.current_index + 1);
    return after.queue.slice(start, start + count);
}

export function createFeature(ctx) {
    const { store, root, signal, storage, api, overlays, services: { queueCommands: commands } } = ctx;
    const registry = ctx.sourceRegistry ?? ctx.sources;
    const state = () => store.get('search');
    const snapshot = () => store.get('room').snapshot;
    const full = () => snapshot()?.queue.length >= 500;
    const find = selector => root.querySelector(selector);
    const emit = (name, payload) => ctx.bus.emit(name, payload);
    const cover = item => api.media.coverUrl(item.song_id ?? item.id, {
        picUrl: item.sourceData?.pic_url || item.picUrl || item.pic_url || item.cover,
        source: item.source, size: '320y320'
    });
    let home, recentSection, results, scroll, filters, rendered, renderedFilter;
    let activeFilter = 'all';
    let visibleItems = [];
    let recent = readRecent(storage);
    let hot;
    const addTimers = new Map();

    // Navigation and retry can remove their own button synchronously on click.
    function pulsePress(button) {
        const kind = pressPulses[button?.dataset.action];
        if (kind && !button.disabled && !button.closest('[inert]')) pulseIcon(button, kind);
    }

    function setAdded(button, added, instant = false) {
        const options = { preset: 'copy', instant };
        if (button.matches('[data-action="import"], [data-action="append_all"]')) options.slot = 'icon';
        if (added) button.dataset.iconState = 'success';
        else delete button.dataset.iconState;
        morphIcon(button, added ? 'check' : 'plus', options);
    }

    function showAdded(button, recentId) {
        // The identity event can replace and reorder every recent card before the command resolves.
        const target = () => {
            if (!recentId) return button;
            const index = recent.findIndex(entry => keyOf(entry) === recentId);
            return recentSection.querySelector(`${recentCard}[data-index="${index}"] [data-action="append"]`);
        };
        const current = target();
        if (!current || !root.contains(current) || current.closest('[hidden], [inert]')) return;
        const key = recentId ?? button;
        addTimers.get(key)?.();
        setAdded(current, true);
        addTimers.set(key, ctx.timeout(() => {
            addTimers.delete(key);
            const active = target();
            if (active && root.contains(active)) setAdded(active, false);
        }, 1100));
    }

    function capacity() {
        const atLimit = full();
        const collection = state().playlist ?? state().biliVideo;
        for (const button of root.querySelectorAll('[data-action="append"], [data-action="import"], [data-action="append_all"]')) {
            button.disabled = atLimit || (button.dataset.action !== 'append' && !collection?.children.length);
        }
        for (const card of recentSection.querySelectorAll(recentCard)) {
            // The context menu remains available even when the queue is full.
            card.setAttribute('aria-keyshortcuts', (atLimit ? '' : 'Enter Space ') + 'Shift+F10 ContextMenu');
            card.setAttribute('aria-description', atLimit ? '队列已满，可打开操作菜单' : '按 Enter 或空格加入队列');
            card.querySelector('md-ripple').disabled = atLimit;
        }
    }

    function recentCards(items) {
        return `<div class="shelf-grid">${items.map((item, index) => `
            <article class="track-card" data-shelf="recent" data-index="${index}" data-media="${item.bvid ? 'video' : 'audio'}"
                tabindex="0" aria-haspopup="menu" aria-label="${esc(item.title)}">
                <md-ripple></md-ripple>
                <md-focus-ring inset></md-focus-ring>
                <div class="track-card__cover">
                    ${image(cover(item), !!item.bvid)}
                    <md-filled-icon-button class="track-card__play" data-action="play_now" aria-label="立即播放 ${esc(item.title)}" title="立即播放">${icon('play')}</md-filled-icon-button>
                    <md-filled-tonal-icon-button class="track-card__add" data-action="append" aria-label="加入队列 ${esc(item.title)}" title="加入队列">${icon('plus')}</md-filled-tonal-icon-button>
                </div>
                <div class="track-card__body">
                    <div class="track-card__title" title="${esc(item.title)}">${esc(splitTrackTitle(item.title).main)}</div>
                    <p class="track-card__meta">${esc(item.artist)}</p>
                    <div class="track-card__badges">${badges(item)}
                        <span class="badge">点过 ${esc(item.count)} 次</span>
                    </div>
                </div>
            </article>`).join('')}</div>`;
    }

    function renderRecent() {
        recentSection.innerHTML = `<header class="shelf__header">
            <h3 class="shelf__title" tabindex="-1">最近常点</h3>
            ${recent.length ? `<md-text-button data-action="clear-recent">${icon('trash-2', true)}清空记录</md-text-button>` : ''}
            </header>${recent.length ? recentCards(recent.slice(0, 4)) : '<p class="field__hint">点播后，常听的曲目会显示在这里。</p>'}`;
        for (const card of recentSection.querySelectorAll(recentCard)) {
            if (addTimers.has(keyOf(recent[Number(card.dataset.index)]))) {
                setAdded(card.querySelector('[data-action="append"]'), true, true);
            }
        }
        capacity();
    }

    function saveRecent(items) {
        recent = items;
        try {
            if (recent.length) storage.set(recentKey, JSON.stringify(recent));
            else storage.remove(recentKey);
        } catch { /* Private mode or a full storage quota: keep this session's list. */ }
        renderRecent();
    }

    function remember(event) {
        const tracks = acceptedTracks(event);
        if (!tracks.length) return;
        const entries = new Map(recent.map(entry => [keyOf(entry), entry]));
        const lastAt = Date.now();
        for (const track of tracks) {
            const item = recentTrack(track);
            if (!item) continue;
            const key = keyOf(item);
            const count = (entries.get(key)?.count ?? 0) + 1;
            entries.set(key, { ...item, count, lastAt });
        }
        saveRecent(rank([...entries.values()]));
    }

    async function loadHot() {
        if (hot) return;
        hot = [];
        const section = find('[data-slot="hot-tracks"]');
        section.setAttribute('aria-busy', 'true');
        section.innerHTML = '<md-linear-progress indeterminate aria-label="正在加载热门曲目"></md-linear-progress>';
        try {
            const result = await registry.run('ncm', 'resolve', '热门', { page: 1, pageSize: 4, signal });
            if (signal.aborted) return;
            if (result.ok) hot = (result.value.items ?? []).filter(item => item.kind === 'track').slice(0, 4);
        } catch { /* Optional recommendations must not interrupt search or ordering. */ }
        if (signal.aborted) return;
        section.setAttribute('aria-busy', 'false');
        section.innerHTML = hot.length ? `<ol class="media-list">${hot.map(hotRow).join('')}</ol>` :
            `<p class="field__hint">暂无热门曲目 <md-text-button data-action="retry-hot">${icon('refresh-cw', true)}重试</md-text-button></p>`;
        capacity();
    }

    function filterItems(s) {
        const aggregated = s.resultType === 'aggregated';
        show(filters, aggregated);
        if (!aggregated) return s.items;
        const counts = { all: s.items.length, ncm: 0, bili: 0 };
        for (const item of s.items) counts[itemSource(item)]++;
        for (const chip of filters.children) {
            const key = chip.dataset.filter;
            const label = `${sources[key]} (${counts[key]})`;
            if (chip.getAttribute('label') !== label) chip.setAttribute('label', label);
            chip.selected = key === activeFilter;
        }
        return activeFilter === 'all' ? s.items : s.items.filter(item => itemSource(item) === activeFilter);
    }

    function resultBody(s) {
        if (s.state === 'loading') return '<md-linear-progress indeterminate aria-label="正在搜索或解析"></md-linear-progress>';
        const collection = s.playlist || s.biliVideo;
        const heading = collection ? hero(s) : '';
        if (s.state !== 'ready' || !s.items.length) {
            const message = s.error || (s.playlist ? (s.playlist.trackCount ? '未获取到歌单曲目' : '歌单为空') : '未找到相关结果');
            return `${heading}<div class="empty-state" data-kind="${s.state === 'error' ? 'error' : 'empty'}">
                <p>${esc(message)}</p><md-outlined-button data-action="retry">${icon('refresh-cw', true)}重新尝试</md-outlined-button></div>`;
        }
        if (!visibleItems.length) return '<div class="empty-state" data-kind="empty"><p>该来源本页暂无结果，请切换筛选。</p></div>';
        return `${heading}
            <section class="track-table">
                <header class="track-table__header" aria-hidden="true"><span>#</span><span>${s.biliVideo ? '分P 选集' : '标题'}</span><span>时长</span><span></span></header>
                <ol class="media-list${s.biliVideo ? ' episode-list' : ''}">${visibleItems.map(row).join('')}</ol>
            </section>`;
    }

    function render() {
        const s = state();
        const newRequest = s.requestId !== rendered?.requestId;
        if (newRequest || s.resultType !== 'aggregated') activeFilter = 'all';
        if (s === rendered && activeFilter === renderedFilter) return;
        if (newRequest || activeFilter !== renderedFilter) scroll.scrollTop = 0;
        rendered = s;
        renderedFilter = activeFilter;
        visibleItems = filterItems(s);
        const idle = s.state === 'idle';
        const returning = idle && home.hidden;
        show(home, idle);
        show(results, !idle);
        results.dataset.state = s.state;
        results.dataset.resultType = s.resultType ?? '';
        results.setAttribute('aria-busy', String(s.state === 'loading'));
        const count = s.state === 'loading' ? '正在搜索或解析' : s.state === 'error' ? '搜索失败' :
            s.biliVideo ? s.total + ' 个分P' : s.playlist ? '歌单 ' + s.total + ' 首' : '本页 ' + visibleItems.length + ' 项';
        const summary = find('[data-slot="search-summary"]');
        const text = idle ? '当前音源：' + (sources[s.source] ?? sources.all) : count;
        if (summary.textContent !== text) {
            summary.textContent = text;
            summary.animate?.({ opacity: [0.45, 1] }, 180);
        }
        show(find('[data-action="clear"]'), !idle);
        if (idle) {
            results.replaceChildren();
            if (returning) home.animate?.({ opacity: [0.4, 1], translate: ['-6px 0', '0 0'] }, 220);
            if (!hot) ctx.guard('render', loadHot)();
            return;
        }
        results.innerHTML = `${resultBody(s)}
            ${(s.hasMore || s.page > 1) && s.state !== 'loading' ?
                `<div class="pagination"><md-outlined-button data-action="prev" ${s.page <= 1 ? 'disabled' : ''}>${icon('skip-back', true)}上一页</md-outlined-button>
                第 ${esc(s.page)} 页<md-outlined-button data-action="next" ${!s.hasMore ? 'disabled' : ''}>${icon('skip-forward', true)}下一页</md-outlined-button></div>` : ''}`;
        capacity();
        for (const node of results.querySelectorAll('.collection-hero, .pagination, .empty-state')) {
            node.animate?.({ opacity: [0.35, 1], translate: ['0 4px', '0 0'] }, 200);
        }
        // Offset the existing CSS keyframes without generating style attributes.
        for (const animation of results.getAnimations?.({ subtree: true }) ?? []) {
            const node = animation.effect?.target;
            if (node?.dataset.motion === 'stagger') {
                animation.effect.updateTiming({ delay: Math.min(Number(node.dataset.index), 8) * 38 });
            }
        }
    }

    async function order(source, item, action, { page, button, recentId } = {}) {
        const adding = ['append', 'append_all', 'mv_append'].includes(action);
        if (!item || (full() && adding)) return;
        const result = await commands.orderFromSource(source, item, action, page, { signal });
        if (!adding || signal.aborted || !result || result.ok === false || result.feedback?.type === 'error') return result;
        const current = snapshot();
        if (result.room && (result.room.session_id !== current?.session_id || result.room.room_id !== current?.room_id)) return result;
        // Older servers may only report an updated snapshot, with no confirmed addition.
        const count = result.queue_result?.accepted ?? result.imported;
        if (count != null ? count > 0 : result.added || result.feedback?.type === 'success') {
            showAdded(button, recentId);
        }
        return result;
    }

    function replay(item, action) {
        const recentId = keyOf(item);
        if (item.bvid) {
            return order('bili', { ...item, picUrl: item.cover, defaultPage: item.bili_page, cid: item.bili_cid }, action, { recentId });
        }
        const mode = item.source === 'ncm_mv' ? 'mv_' + action : action;
        return order('ncm', {
            kind: 'track', actions: [mode], mvId: item.id,
            sourceData: { source: 'ncm', song_id: item.song_id, title: item.title, artist: item.artist,
                album: item.album, pic_url: item.cover, duration_ms: item.durationMs }
        }, mode, { recentId });
    }

    async function recentMenu(event) {
        const card = event.target.closest(recentCard);
        if (!card) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || card.closest('[inert], [hidden]')) return;
        const item = recent[Number(card.dataset.index)];
        if (!item) return;
        const key = keyOf(item);
        let { clientX: x, clientY: y } = event;
        if (event.type === 'keydown') {
            const rect = card.getBoundingClientRect();
            x = rect.left + rect.width / 2;
            y = rect.top + rect.height / 2;
        }
        const action = await overlays.popover.openAt(x, y, [
            { id: 'play', label: '立即播放', icon: 'play' },
            { id: 'enqueue', label: '加入队列', icon: 'plus', disabled: full() },
            { id: 'remove', label: '从最近常点移除', icon: 'trash-2', tone: 'danger' }
        ], { signal });
        if (!action || signal.aborted || recentSection.closest('[inert], [hidden]')) return;
        // A successful order can re-rank the entire shelf while the menu is open.
        const index = recent.findIndex(entry => keyOf(entry) === key);
        if (index < 0) return;
        const current = recent[index];
        if (action === 'play') return replay(current, 'play_now');
        if (action === 'enqueue') return replay(current, 'append');
        if (action !== 'remove') return;
        saveRecent(recent.filter((_, i) => i !== index));
        const cards = recentSection.querySelectorAll(recentCard);
        const next = cards[Math.min(index, cards.length - 1)] ?? recentSection.querySelector('.shelf__title');
        next.focus({ preventScroll: true });
        overlays.toast.show(`已从最近常点移除「${current.title}」`, 'success', { signal });
    }

    async function click(event) {
        const button = event.target.closest('[data-action], [data-query], [data-filter]');
        if (button?.disabled || event.target.closest('[inert]')) return;
        const s = state();
        if (!event.detail) pulsePress(button); // Keyboard and programmatic activation.
        if (button?.dataset.query) return emit('search:submit', { source: 'ncm', query: button.dataset.query, page: 1 });
        if (button?.dataset.filter) {
            if (s.resultType !== 'aggregated') return;
            // Filter chips toggle themselves. A second click must keep one source selected.
            button.selected = true;
            button.animate?.({ scale: [0.96, 1.02, 1] }, 220);
            activeFilter = button.dataset.filter;
            return render();
        }
        let action = button?.dataset.action;
        if (action === 'clear-recent') return saveRecent([]);
        if (action === 'retry-hot') {
            hot = null;
            return loadHot();
        }
        if (action === 'clear') return emit('search:clear', {});
        if (['prev', 'next', 'retry'].includes(action)) {
            const page = s.page + (action === 'prev' ? -1 : action === 'next' ? 1 : 0);
            return emit('search:submit', { source: s.source, query: s.query, page });
        }
        if (action === 'play_now' || action === 'replace') pulseIcon(button, 'nudge-right');
        if (action === 'import' || action === 'replace') {
            return order('playlist', s.playlist, action === 'replace' ? 'play_now' : 'append', { button });
        }
        if (action === 'append_all') return order('bili', s.biliVideo, action, { button });
        if (action === 'play_now' && s.biliVideo && button.closest('.collection-hero')) {
            return order('bili', s.biliVideo, action, { page: s.items.find(item => item.isDefault) ?? s.items[0] });
        }

        const node = event.target.closest('[data-index]');
        if (!node) return;
        const { shelf, index } = node.dataset;
        const currentItem = () => (shelf === 'recent' ? recent : shelf === 'hot' ? hot : visibleItems)?.[Number(index)];
        const item = currentItem();
        if (!item) return;
        action ??= 'append';
        if (shelf === 'recent') return replay(item, action);
        if (action === 'more') {
            const filter = activeFilter;
            const actions = Object.entries(labels).filter(([id]) => item.actions?.includes(id))
                .map(([id, label]) => ({ id, label, icon: actionIcons[id], disabled: id === 'mv_append' && full() }));
            if (item.kind === 'video') actions.push({ id: 'pages', label: '查看分P', icon: 'list-music' });
            if (!actions.length) return;
            action = await overlays.popover.open(button, actions, { signal });
            if (!action || signal.aborted || s.requestId !== state().requestId || filter !== activeFilter ||
                !root.contains(node) || item !== currentItem()) return;
            if (action === 'pages') return emit('search:submit', { source: 'bili', query: item.bvid, page: 1 });
        }
        const addButton = node.querySelector('[data-action="append"]');
        if (shelf === 'hot') return order('ncm', item, action, { button: addButton });
        if (s.biliVideo) return order('bili', s.biliVideo, action, { page: item, button: addButton });
        return order(s.playlist ? 'playlist' : itemSource(item), item, action, { button: addButton });
    }

    function mount() {
        root.innerHTML = `<section class="stage-pane search">
            <header class="pane-header stage__header">
                <div class="stage__heading">
                    <h2 class="pane-header__title" data-slot="stage-title">探索与点歌</h2>
                    <span class="pane-header__meta" data-slot="search-summary" role="status"></span>
                </div>
                <div class="stage__header-end">
                    <md-chip-set class="source-filter-chips" data-slot="source-filters" aria-label="筛选搜索来源" hidden inert>
                        <md-filter-chip data-filter="all"></md-filter-chip>
                        <md-filter-chip data-filter="ncm"></md-filter-chip>
                        <md-filter-chip data-filter="bili"></md-filter-chip>
                    </md-chip-set>
                    <md-text-button data-action="clear" hidden>${icon('x', true)}返回主页</md-text-button>
                </div>
            </header>
            <div class="pane-scroll stage__body">
                <div class="discovery-home">
                    <section class="home-shelf shelf" data-slot="recent-tracks"></section>
                    <section class="home-shelf shelf">
                        <header class="shelf__header"><h3 class="shelf__title">热门点歌</h3>
                            <md-text-button data-action="more-hot" data-query="热门">${icon('arrow-right', true)}查看更多</md-text-button></header>
                        <div data-slot="hot-tracks"></div>
                    </section>
                </div>
                <section class="search-results" data-slot="search-results" hidden inert></section>
            </div>
        </section>`;
        scroll = find('.stage__body');
        filters = find('[data-slot="source-filters"]');
        home = find('.discovery-home');
        recentSection = find('[data-slot="recent-tracks"]');
        results = find('.search-results');
        signal.addEventListener('abort', () => {
            for (const cancel of addTimers.values()) cancel();
            addTimers.clear();
        }, { once: true });
        ctx.listen(root, 'pointerdown', event => {
            if (event.button === 0) pulsePress(event.target.closest('[data-action]'));
        });
        ctx.listen(root, 'click', click);
        ctx.listen(recentSection, 'contextmenu', recentMenu, true);
        ctx.listen(recentSection, 'keydown', event => {
            if (event.isComposing || event.defaultPrevented) return;
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) return recentMenu(event);
            if (!event.target.matches(recentCard) || !['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            if (!event.repeat && !full()) event.target.click();
        });
        ctx.listen(root, 'error', event => {
            const img = event.target;
            if (img.tagName !== 'IMG' || !root.contains(img)) return;
            img.insertAdjacentHTML('afterend', icon(img.closest('[data-media="video"], .video-preview') ? 'video' : 'music'));
            img.remove();
        }, true);
        ctx.on('queue:identity', remember);
        ctx.subscribe('search', s => s, render);
        ctx.subscribe('room', s => s.snapshot?.queue.length, capacity);
        renderRecent();
    }
    return { mount, render };
}
