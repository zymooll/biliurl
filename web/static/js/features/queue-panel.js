import { patchKeyedList } from '../core/dom.js';
import { pulseIcon } from '../core/icon-motion.js';
import { flip, cancelMotion } from '../core/motion.js';

const icon = id => `<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-${id}"></use></svg>`;
const eqBars = '<span class="playing-eq" aria-hidden="true"><span></span><span></span><span></span></span>';
const source = t => t.source || (t.bvid ? 'bili' : 'ncm');
const identity = t => source(t) === 'bili' ? `b:${t.bvid}:${t.bili_cid}:${t.bili_page}`
    : source(t) === 'ncm_mv' ? `m:${t.mv_id}:${t.song_id}` : 'n:' + t.song_id;
const title = t => t.title || t.bvid || (t.mv_id ? 'MV ' + t.mv_id : '歌曲 ' + t.song_id);
function duration(ms) {
    const sec = Math.floor(ms / 1000);
    return sec > 0 ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') : '';
}

function badges(t, state) {
    const src = source(t);
    const label = src === 'bili' ? 'B站' : src === 'ncm_mv' ? '网易云 MV' : '网易云';
    return `<span class="badge" data-kind="source" data-source="${src === 'bili' || src === 'ncm_mv' ? src : 'ncm'}">${label}</span>`
        + (src === 'bili' && t.bili_page > 1 ? `<span class="badge" data-kind="page">P${Number(t.bili_page)}</span>` : '')
        + (state === 'playing' ? `<span class="badge" data-kind="playing">${eqBars}播放中</span>`
            : state === 'paused' ? '<span class="badge" data-kind="paused">已暂停</span>'
            : state === 'prefetch' ? '<span class="badge" data-kind="prefetch">预加载</span>' : '');
}

// Replay a known edit on instance keys only if the authoritative order agrees.
function reconcile(old, room, hint, allocate) {
    let candidates = old.slice();
    if (hint) {
        const { cmd, result } = hint;
        if (cmd.kind === 'move') candidates.splice(cmd.to, 0, candidates.splice(cmd.from, 1)[0]);
        if (cmd.kind === 'remove') candidates.splice(cmd.index, 1);
        if (cmd.body?.replace) candidates = [];
        if (cmd.kind === 'add' && result?.accepted) {
            candidates.splice(candidates.length - result.evicted, result.evicted);
            const mode = cmd.body.mode;
            if (mode !== 'append' && hint.before.current_index < 0) candidates = [];
            const pos = mode === 'append' ? candidates.length : Math.min(candidates.length, hint.before.current_index + 1);
            candidates.splice(pos, 0, ...room.queue.slice(pos, pos + result.accepted).map(allocate));
        }
        if (candidates.length !== room.queue.length ||
            candidates.some((r, i) => r?.id !== identity(room.queue[i]))) candidates = cmd.body?.replace ? [] : old;
    }
    const groups = new Map();
    for (const row of candidates) {
        if (!groups.has(row.id)) groups.set(row.id, []);
        groups.get(row.id).push(row);
    }
    return room.queue.map(item => ({ ...(groups.get(identity(item))?.shift() ?? allocate(item)), item }));
}

const show = (node, visible) => { node.hidden = node.inert = !visible; };

// Keep server indices for commands even when the current track is shown first.
function project(rows, room) {
    const indexed = rows.map((row, index) => ({ ...row, index }));
    if (!room || room.current_index < 0) return indexed;
    const { current_index: current, play_mode: mode, prefetch_index: next } = room;
    const before = indexed.slice(0, current);
    const after = indexed.slice(current + 1);
    if (mode === 0 || mode === 1) return [indexed[current], ...after, ...before];
    const remaining = before.concat(after);
    if (mode === 3 && next >= 0 && next !== current) {
        return [indexed[current], indexed[next], ...remaining.filter(row => row.index !== next)];
    }
    return [indexed[current], ...remaining];
}

export function createFeature(ctx) {
    const { root, store, api, services: { queueCommands: commands }, signal } = ctx;
    const find = q => root.querySelector(q);
    const visible = () => store.get('shell').activeSection === 'queue';
    let scroll, list, previous, hint, pending, previousPlayback;
    let serial = 0, rows = [];
    const allocate = item => ({ id: identity(item), key: 'item-' + ++serial });

    function thumbnail(art, item) {
        const src = api.media.coverUrl(item.song_id, {
            picUrl: item.pic_url, source: source(item), size: '100y100'
        }) || '';
        const symbol = source(item) === 'ncm' ? 'music' : 'video';
        if (art.dataset.url === src && art.dataset.icon === symbol) return;
        art.dataset.url = src;
        art.dataset.icon = symbol;
        art.dataset.state = src ? 'loading' : 'empty';
        art.innerHTML = src ? '<img alt="" loading="lazy" referrerpolicy="no-referrer">' : icon(symbol);
        if (src) art.firstElementChild.src = src;
    }

    function create() {
        const el = root.ownerDocument.createElement('li');
        el.className = 'media-row queue-row';
        el.dataset.slot = 'queue-item';
        el.innerHTML = `<button type="button" class="queue-row__jump" data-action="jump">
            <span class="media-row__index" data-numeric></span>
            <span class="media-row__cover"></span>
            <span class="media-row__body">
                <span class="media-row__title">${icon('play')} <span></span></span><span class="media-row__meta"></span>
                <span class="media-row__badges"></span>
            </span>
            <md-ripple></md-ripple>
            <md-focus-ring></md-focus-ring>
          </button>
          <md-icon-button class="media-row__overflow" data-action="more" aria-haspopup="menu" aria-expanded="false" aria-label="更多操作" title="更多操作">${icon('ellipsis')}</md-icon-button>`;
        return el;
    }

    function patch(room, animate, playback) {
        pending?.cancel();
        pending = undefined;
        const display = project(rows, room);
        const keys = new Set(rows.map(row => row.key));
        const apply = () => {
            if (signal.aborted) return;
            pending = undefined;
            const motion = animate && visible();
            const update = (node, { item, key, index }, position) => {
                const track = index === room.current_index ? 'playing' : index === room.prefetch_index ? 'prefetch' : 'normal';
                const badge = track === 'playing' ? playback : track;
                const playing = badge === 'playing';
                const paused = badge === 'paused';
                const fresh = !node.dataset.key;
                const changed = node.dataset.track !== track || node.dataset.playing !== String(playing) ||
                    node.dataset.paused !== String(paused);
                if (motion && fresh) node.dataset.motion = 'entering';
                else if (motion && node.dataset.position !== String(position)) node.dataset.motion = 'moving';
                else delete node.dataset.motion;
                node.inert = false;
                Object.assign(node.dataset, { key, index, position, track, playing, paused,
                    source: source(item), media: source(item) === 'ncm' ? 'audio' : 'video' });
                node.setAttribute('aria-current', String(track === 'playing'));
                const jump = node.firstElementChild;
                const [idx, art, body] = jump.children;
                idx.textContent = index + 1;
                thumbnail(art, item);
                jump.setAttribute('aria-label', '跳播 ' + title(item));
                const heading = body.children[0];
                heading.lastElementChild.textContent = heading.title = title(item);
                body.children[1].textContent = [item.artist, duration(item.duration_ms)].filter(Boolean).join(' · ');
                if (fresh || changed) {
                    const labels = body.children[2];
                    labels.innerHTML = badges(item, badge);
                    // Keep the row transform available for FLIP, even on playback-only updates.
                    if (!fresh && visible()) labels.animate?.({ opacity: [0.45, 1], translate: ['0 2px', '0 0'] }, 180);
                }
            };
            const diff = () => patchKeyedList(list, display, { key: r => r.key, create, update });
            if (motion) return flip(list, diff, { duration: 380, signal });
            diff();
        };
        let leaving = false;
        for (const el of list.children) {
            el.inert = !keys.has(el.dataset.key);
            if (animate && el.inert) {
                el.dataset.motion = 'leaving';
                leaving = true;
            }
        }
        if (leaving) pending = { cancel: ctx.timeout(apply, 200), apply };
        else return apply();
    }

    function stopMotion() {
        for (const node of list.children) {
            cancelMotion(node);
            delete node.dataset.motion;
        }
        if (pending) {
            pending.cancel();
            return pending.apply();
        }
    }

    function render() {
        const state = store.get('room');
        const room = state.snapshot;
        const synced = state.status === 'active' && state.sync === 'synced' && state.connection === 'connected';
        const playback = Boolean(room?.is_paused) ? 'paused' : synced ? 'playing' : 'normal';
        const same = previous && room && previous.session_id === room.session_id && previous.room_id === room.room_id;
        const unchanged = same && previous.rev === room.rev && previous.current_index === room.current_index &&
            previous.prefetch_index === room.prefetch_index && previous.play_mode === room.play_mode &&
            previous.current_media_type === room.current_media_type;
        const edit = same && hint?.after === room && hint.before.rev === previous.rev ? hint : null;
        hint = null;
        previous = room;
        if (unchanged && previousPlayback === playback) return;
        previousPlayback = playback;
        if (!unchanged) rows = room ? reconcile(same ? rows : [], room, edit, allocate) : [];
        const queue = find('.queue');
        const full = rows.length >= 500;
        find('[data-queue-rev]').textContent = 'rev ' + (room?.rev ?? 0);
        const count = find('[data-queue-count]');
        const total = rows.length + ' / 500';
        if (count.textContent !== total) {
            count.textContent = total;
            if (same && visible()) count.animate?.({ scale: [0.96, 1.04, 1] }, 220);
        }
        queue.dataset.hasItems = String(rows.length > 0);
        queue.dataset.capacity = full ? 'full' : 'available';
        const limit = find('[data-queue-limit]');
        show(limit, full);
        limit.textContent = !full ? '' : room.current_index < 0 ?
            '队列已满 · 500 / 500。当前暂无播放，插播或立即播放会替换整个队列。' :
            '队列已满 · 500 / 500。请先移除部分曲目。插播或立即播放会替换队尾曲目。';
        show(find('[data-queue-empty]'), !rows.length);
        show(list, !!rows.length);
        if (!same) scroll.scrollTop = 0;
        return patch(room, !unchanged && same && rows.length && visible(), playback);
    }

    async function click(event) {
        const button = event.target.closest('[data-action], [data-query], [data-filter]');
        if (!button || button.disabled) return;
        const action = button.dataset.action;
        const row = button.closest('.queue-row');
        if (!row || row.inert || !visible()) return;
        const key = row.dataset.key;
        let index = rows.findIndex(r => r.key === key);
        if (index < 0) return;
        if (action === 'jump') {
            pulseIcon(button.querySelector('.media-row__title .icon'), 'nudge-right');
            return commands.jump(index, { signal });
        }
        if (action !== 'more') return;
        const selection = await ctx.overlays.popover.open(button, [
            { id: 'pin', icon: 'arrow-up-to-line', label: '置顶', disabled: !index },
            { id: 'up', icon: 'arrow-up', label: '上移', disabled: !index },
            { id: 'down', icon: 'arrow-down', label: '下移', disabled: index === rows.length - 1 },
            { id: 'remove', icon: 'trash-2', tone: 'danger', label: '从队列移除' }
        ], { signal });
        if (signal.aborted || !selection || !visible()) return;
        index = rows.findIndex(r => r.key === key);
        if (index < 0) return;
        if (selection === 'pin' && index > 0) return commands.pinToTop(index, { signal });
        if (selection === 'remove') return commands.remove(index, { signal });
        if (selection === 'up' && index > 0) return commands.move(index, index - 1, { signal });
        if (selection === 'down' && index < rows.length - 1) return commands.move(index, index + 1, { signal });
    }

    function mount() {
        root.innerHTML = `<section class="queue-pane queue">
            <header class="pane-header queue__header">
                <div class="queue__heading">
                    <h2 class="pane-header__title">同步队列</h2>
                    <span class="badge" data-queue-count>0 / 500</span>
                </div>
                <span class="badge queue__rev" data-queue-rev data-numeric>rev 0</span>
            </header>
            <div class="pane-scroll queue__scroll">
                <div class="queue-limit" data-queue-limit role="status" hidden inert></div>
                <ol class="queue-list" data-queue-list data-slot="queue-list" aria-label="同步队列曲目"></ol>
                <div class="queue-empty" data-queue-empty hidden inert><p>队列中暂无曲目</p></div>
            </div>
        </section>`;
        scroll = find('.queue__scroll');
        list = find('[data-queue-list]');
        ctx.listen(root, 'click', click);
        ctx.listen(root, 'error', e => {
            if (e.target.tagName !== 'IMG' || !root.contains(e.target)) return;
            const art = e.target.parentElement;
            art.dataset.state = 'error';
            if (art.classList.contains('media-row__cover')) art.innerHTML = icon(art.dataset.icon);
            else e.target.remove();
        }, true);
        ctx.listen(root, 'load', e => {
            if (e.target.tagName === 'IMG' && root.contains(e.target)) e.target.parentElement.dataset.state = 'ready';
        }, true);
        ctx.listen(list, 'animationend', e => {
            if (e.target.dataset.motion !== 'leaving') delete e.target.dataset.motion;
        });
        ctx.on('queue:identity', value => { hint = value; });
        ctx.subscribe('room', s => s, render);
        ctx.subscribe('shell', s => s.activeSection, section => { if (section !== 'queue') return stopMotion(); });
    }
    return { mount, render };
}
