import { morphIcon, pulseIcon } from '../core/icon-motion.js';

const levels = {
    standard: '标准音质', higher: '较高音质', exhigh: '极高音质',
    lossless: '无损音质', hires: 'Hi-Res 音质'
};
const connections = {
    waiting: '等待 VRChat 认领', connected: 'VRChat 已连接',
    offline: 'VRChat 已离线', 'claim-expired': '认领窗口已结束'
};
const syncLabels = {
    idle: '尚未同步', syncing: '同步中', synced: '已同步',
    stale: '同步中断，显示上次数据', retrying: '正在重试同步', error: '同步失败'
};
const icon = name => `<svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;

export function createFeature(ctx) {
    const { root, store, services: { roomSession: service } } = ctx;
    const find = selector => root.querySelector(selector);
    const slot = key => find(`[data-slot="${key}"]`);
    const show = (node, visible) => { node.hidden = node.inert = !visible; };
    let busy = false;
    let session;
    let roomId;
    let copyRequest = 0;
    let cancelCopy;
    let cancelJoinFocus;
    let qualityMenu;

    function setLabel(node, text, instant = false) {
        if (node.textContent === text) return;
        const animate = !instant && node.textContent && text;
        node.textContent = text;
        if (animate) node.animate?.({ opacity: [0.4, 1], translate: ['0 2px', '0 0'] }, 180);
    }

    function resetCopy(instant = false) {
        cancelCopy?.();
        cancelCopy = undefined;
        const button = find('[data-action="copy"]');
        if (button?.dataset.iconState !== 'success') return;
        delete button.dataset.iconState;
        morphIcon(button, 'copy', { preset: 'copy', slot: 'icon', instant });
        setLabel(slot('copy-text'), '复制房间号', instant);
    }

    function discardCopy() {
        // An outstanding clipboard write can finish after a room change or pagehide.
        copyRequest++;
        resetCopy(true);
    }

    // These layers stay mounted throughout both directions of the CSS transition.
    function activate(node, active) {
        node.inert = !active;
        node.setAttribute('aria-hidden', String(!active));
    }

    function setJoining(joining, restore = true) {
        const bar = slot('setup-action-bar');
        const input = find('#room-join-code');
        cancelJoinFocus?.();
        bar.dataset.joining = String(joining);
        find('[data-action="join-open"]').setAttribute('aria-expanded', String(joining));
        activate(slot('setup-buttons'), !joining);
        activate(find('#room-join-form'), joining);
        input.setCustomValidity('');
        if (joining) {
            cancelJoinFocus = ctx.timeout(() => input.focus({ preventScroll: true }), 60);
        } else {
            input.value = '';
            if (restore) find('[data-action="join-open"]').focus({ preventScroll: true });
        }
    }

    function setBinding(open, restore = true) {
        const panel = slot('room-bind');
        const trigger = find('[data-action="bind"]');
        panel.dataset.open = String(open);
        activate(panel, open);
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            find('#room-bind-name').value = service.getSnapshot()?.username || store.get('preferences').username;
            find('#room-bind-name').focus();
        } else if (restore) trigger.focus({ preventScroll: true });
    }

    async function chooseQuality(trigger) {
        const room = service.getSnapshot();
        if (!room || qualityMenu || busy) return;
        qualityMenu = new AbortController();
        const signal = AbortSignal.any([ctx.signal, qualityMenu.signal]);
        const items = Object.entries(levels).map(([id, label]) => ({
            id, label, selected: id === room.audio_level
        }));
        let choice;
        trigger.setAttribute('aria-expanded', 'true');
        try {
            choice = await ctx.overlays.popover.open(trigger, items, { signal });
        } finally {
            qualityMenu = null;
            trigger.setAttribute('aria-expanded', 'false');
        }
        const current = service.getSnapshot();
        if (signal.aborted || !choice || !current || current.session_id !== room.session_id ||
            current.room_id !== room.room_id || current.audio_level === choice) return;
        const updated = await perform(() => service.setAudioLevel(choice, { signal: ctx.signal }));
        if (ctx.signal.aborted || session !== room.session_id) return;
        if (updated?.audio_level === choice) {
            ctx.overlays.toast.show('已切换为「' + levels[choice] + '」', 'success', { signal: ctx.signal });
        }
        if (root.ownerDocument.activeElement === root.ownerDocument.body) trigger.focus({ preventScroll: true });
    }

    function tick() {
        const { snapshot: room, lastSyncedAt, sync } = store.get('room');
        if (!room) return;
        const elapsed = Math.max(0, Math.floor((Date.now() - lastSyncedAt) / 1000));
        const details = [];
        if (room.last_heartbeat_ago_sec != null) {
            details.push(`上次心跳距今约 ${Math.round(room.last_heartbeat_ago_sec + elapsed)} 秒`);
        }
        if (!room.claimed) {
            const seconds = Math.max(0, room.claim_open_seconds - elapsed);
            details.push(seconds ? `认领窗口剩余 ${seconds} 秒` : '可重新开放认领');
        } else if (!room.vrc_connected) details.push('已认领，断开后可重新开放');
        if (sync !== 'synced') details.push(`上次同步于 ${elapsed} 秒前`);
        slot('room-heartbeat').textContent = details.join(' · ');
    }

    function renderPool() {
        const { status, data: p, error } = store.get('pool');
        const bar = slot('pool-status');
        bar.dataset.state = status;
        const stats = slot('pool-stats');
        show(stats, !!p);
        if (p) {
            slot('pool-rooms').textContent = (p.active_rooms ?? p.comm_slots_used) + ' / ' + p.comm_slots_total + ' 槽';
            slot('pool-audio').textContent = p.audio_pool_pinned + ' / ' + p.audio_pool_total;
            slot('pool-covers').textContent = p.cover_pool_pinned + ' / ' + p.cover_pool_total;
        }
        const failed = status === 'error';
        const message = slot('pool-message');
        message.textContent = failed ? '资源池更新失败 · ' + error : '正在读取服务器资源池';
        show(message, failed || !p);
        show(find('[data-action="pool"]'), failed);
    }

    function render() {
        const { snapshot: room, status, connection, sync, syncError } = store.get('room');
        const pending = busy || ['joining', 'creating'].includes(status) || (status === 'restoring' && sync === 'syncing');
        const prefs = store.get('preferences');
        root.dataset.room = status;
        show(slot('room-setup'), !room);
        show(slot('room-active'), !!room);
        const message = { creating: '正在申请房间号', joining: '正在加入房间', restoring: '正在恢复房间',
            expired: '原房间已过期或已关闭' }[status];
        slot('room-message').textContent = message ?? '';
        show(slot('room-message'), !!message);
        const label = slot('sync-status');
        label.dataset.sync = sync;
        setLabel(label, syncLabels[sync]);
        slot('sync-error').textContent = syncError || '';
        show(slot('sync-error'), !!syncError);
        show(label, sync !== 'idle');
        show(find('[data-action="refresh"]'), ['error', 'stale'].includes(sync));
        for (const node of root.querySelectorAll(
            'md-outlined-text-field, md-filled-button, md-filled-tonal-button, md-outlined-button, md-text-button, #room-join-code, .room-quality-trigger'
        )) {
            node.disabled = pending;
        }
        if (find('#room-name') !== root.ownerDocument.activeElement) find('#room-name').value = prefs.username;
        renderPool();
        if (session !== room?.session_id || roomId !== room?.room_id) {
            session = room?.session_id;
            roomId = room?.room_id;
            qualityMenu?.abort();
            setBinding(false, false);
            setJoining(false, false);
            discardCopy();
        }
        const code = slot('room-code');
        code.dataset.roomCode = room?.room_code ?? '';
        setLabel(code, code.dataset.roomCode);
        if (!room) return;
        slot('room-connection').dataset.connection = connection;
        setLabel(slot('room-connection'), connections[connection]);
        slot('room-user').dataset.user = room.username ? 'bound' : 'anonymous';
        setLabel(slot('room-user'), room.username ? '用户 ' + room.username : '匿名临时房间');
        setLabel(slot('bind-label'), room.username ? '切换用户' : '绑定用户');
        const level = room.audio_level ?? 'standard';
        slot('quality').dataset.level = level;
        setLabel(slot('quality-label'), levels[level] || level);
        slot('slots').textContent = [['通信', room.comm_slot], ['音频', room.audio_slot], ['封面', room.cover_slot]]
            .map(([name, id]) => name + (id != null && id >= 0 ? ' #' + id : '未分配')).join(' · ');
        tick();
    }

    async function perform(task) {
        if (busy) return;
        busy = true;
        render();
        try { return await task(); }
        finally {
            busy = false;
            if (!ctx.signal.aborted) render();
        }
    }

    async function click(event) {
        const button = event.target.closest('[data-action]');
        if (!button || button.disabled || button.closest('[inert]')) return;
        switch (button.dataset.action) {
            case 'create': return find('[data-form="create"]').requestSubmit();
            case 'join-open':
                pulseIcon(button, 'nudge-right');
                return setJoining(true);
            case 'quality': return chooseQuality(button);
            case 'bind':
                pulseIcon(button, 'pop');
                return setBinding(slot('room-bind').dataset.open !== 'true');
            case 'join-cancel':
            case 'cancel':
                button.animate?.({ scale: [0.94, 1] }, 160);
                return button.dataset.action === 'join-cancel' ? setJoining(false) : setBinding(false);
            case 'refresh':
            case 'pool':
                pulseIcon(button, 'spin');
                return button.dataset.action === 'pool' ? service.refreshPool() : service.refreshRoom();
            case 'reopen':
                pulseIcon(button, 'spin');
                return perform(() => service.reopenRoom({ signal: ctx.signal }));
            case 'switch':
                pulseIcon(button, 'nudge-right');
                return perform(() => service.switchRoom({ signal: ctx.signal }));
            case 'close':
                pulseIcon(button, 'pop');
                return perform(() => service.closeRoom({ signal: ctx.signal }));
            case 'copy': {
                const request = ++copyRequest;
                if (await service.copyRoomCode() && !ctx.signal.aborted && request === copyRequest) {
                    cancelCopy?.();
                    morphIcon(button, 'check', { preset: 'copy', slot: 'icon' });
                    button.dataset.iconState = 'success';
                    setLabel(slot('copy-text'), '已复制');
                    cancelCopy = ctx.timeout(resetCopy, 1800);
                }
            }
        }
    }

    async function submit(event) {
        event.preventDefault();
        if (busy || event.target.closest('[inert]')) return;
        const kind = event.target.dataset.form;
        if (kind === 'create') {
            if (slot('setup-action-bar').dataset.joining === 'true') return find('#room-join-code').focus();
            pulseIcon(find('[data-action="create"]'), 'pop');
            const username = find('#room-name').value;
            return perform(() => service.createRoom({ username, audioLevel: 'standard' }, { signal: ctx.signal }));
        }
        if (kind === 'join') {
            const input = find('#room-join-code');
            input.value = input.value.replace(/\D/g, '');
            if (!/^\d{4}$/.test(input.value)) {
                input.setCustomValidity('请输入 4 位数字房间号');
                return input.reportValidity();
            }
            pulseIcon(event.target.querySelector('[type="submit"]'), 'nudge-right');
            const joined = await perform(() => service.joinRoom(input.value, { signal: ctx.signal }));
            if (!ctx.signal.aborted && !joined) input.focus();
        } else if (kind === 'bind') {
            const input = find('#room-bind-name');
            if (!input.value.trim()) return input.focus();
            pulseIcon(event.target.querySelector('[type="submit"]'), 'pop');
            const bound = await perform(() => service.bindUser(input.value, { signal: ctx.signal }));
            if (ctx.signal.aborted || slot('room-bind').inert) return;
            if (bound) setBinding(false);
            else input.focus();
        }
    }

    function mount() {
        root.innerHTML = `<section class="room-pane room" aria-label="房间控制台">
          <header class="pane-header room-pane__header">
            <h2 class="pane-header__title">房间控制台</h2>
            <span class="badge room-sync-badge" data-sync data-slot="sync-status" role="status"></span>
          </header>
          <div class="pane-scroll room-pane__body">
            <div class="room-setup" data-slot="room-setup">
              <p class="room-setup__description">在 VRChat 中输入 4 位房间号即可同步队列。直接点歌也会自动申请房间。</p>
              <form class="room-setup__form" data-form="create">
                <div class="room-setup__fields">
                  <md-outlined-text-field id="room-name" label="绑定用户名（可选）" maxlength="32"
                    placeholder="留空创建匿名房间" supporting-text="绑定用户名可跨会话保存队列。"></md-outlined-text-field>
                </div>
              </form>
              <div class="room-setup__action-bar" data-slot="setup-action-bar" data-joining="false">
                <div class="room-setup__buttons" data-slot="setup-buttons">
                  <md-filled-button type="button" class="room-setup__create" data-action="create">${icon('plus')}创建</md-filled-button>
                  <md-filled-tonal-button type="button" class="room-setup__join" data-action="join-open" aria-controls="room-join-form" aria-expanded="false">${icon('arrow-right')}加入</md-filled-tonal-button>
                </div>
                <form class="room-join-expand" id="room-join-form" data-form="join" inert aria-hidden="true">
                  <input id="room-join-code" class="room-join-expand__input" type="text" inputmode="numeric" maxlength="4" placeholder="4位房号" aria-label="4位房间号" autocomplete="off" required>
                  <md-filled-button type="submit" class="room-join-expand__submit">${icon('arrow-right')}加入</md-filled-button>
                  <md-text-button type="button" class="room-join-expand__cancel" data-action="join-cancel">取消</md-text-button>
                </form>
              </div>
            </div>
            <div data-slot="room-message" role="status"></div>
            <div class="room-summary" data-slot="room-active" hidden inert>
              <div class="room-summary__header">
                <strong class="room-summary__code tabular-nums" data-numeric data-slot="room-code" data-room-code></strong>
                <md-filled-tonal-button type="button" data-action="copy" aria-label="复制房间号" title="复制房间号">
                  ${icon('copy')}<span data-slot="copy-text">复制房间号</span>
                </md-filled-tonal-button>
              </div>
              <div class="room-summary__meta">
                <span class="connection-status" data-slot="room-connection"></span>
                <span class="connection-status__detail room-summary__detail" data-slot="room-heartbeat" data-numeric></span>
              </div>
              <div class="room-summary__meta" data-slot="room-meta">
                <span class="badge" data-slot="room-user"></span>
                <button type="button" class="room-quality-trigger" data-action="quality" data-slot="quality" data-level="standard" aria-haspopup="menu" aria-expanded="false">
                  <md-ripple></md-ripple>
                  <md-focus-ring></md-focus-ring>
                  <span data-slot="quality-label">标准音质</span>
                  <svg class="icon room-quality-trigger__arrow" aria-hidden="true" focusable="false"><use href="#i-chevron-down"/></svg>
                </button>
                <span class="room-summary__detail" data-slot="slots"></span>
              </div>
              <div class="room-summary__actions" data-slot="room-actions">
                <md-filled-tonal-button type="button" data-action="bind" aria-expanded="false" aria-controls="room-bind-content">
                  ${icon('users')}<span data-slot="bind-label"></span>
                </md-filled-tonal-button>
                <md-filled-tonal-button type="button" data-action="reopen" title="重新开放认领">${icon('refresh-cw')}重开认领</md-filled-tonal-button>
                <md-outlined-button type="button" data-action="switch">${icon('arrow-right')}换房</md-outlined-button>
                <md-filled-tonal-button type="button" class="button--danger" data-action="close">${icon('x')}关闭房间</md-filled-tonal-button>
                <div class="room-bind contextual-popover" id="room-bind-content" data-slot="room-bind" data-open="false" inert aria-hidden="true">
                  <span class="contextual-popover__caret" aria-hidden="true"></span>
                  <form class="room-bind__inner" id="room-bind-form" data-form="bind">
                    <md-outlined-text-field id="room-bind-name" label="要绑定的用户名" maxlength="32" required></md-outlined-text-field>
                    <div class="room-bind__actions">
                      <md-filled-button type="submit">${icon('check')}确认绑定</md-filled-button>
                      <md-text-button type="button" data-action="cancel">取消</md-text-button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
            <p class="field__error" data-slot="sync-error" role="alert" hidden></p>
            <md-text-button type="button" data-action="refresh">${icon('refresh-cw')}重试同步</md-text-button>
            <section class="pool-status" data-slot="pool-status" aria-label="资源池统计">
              <dl data-slot="pool-stats" data-numeric hidden>
                <dt>活跃房间</dt><dd data-slot="pool-rooms"></dd>
                <dt>共享音频池</dt><dd data-slot="pool-audio"></dd>
                <dt>封面池</dt><dd data-slot="pool-covers"></dd>
              </dl>
              <p data-slot="pool-message"></p>
              <md-text-button type="button" data-action="pool">${icon('refresh-cw')}重试</md-text-button>
            </section>
          </div>
        </section>`;
        ctx.listen(root, 'click', click);
        ctx.listen(root, 'submit', submit);
        ctx.listen(find('#room-name'), 'input', e => store.update('preferences', s => ({ ...s, username: e.target.value })));
        const code = find('#room-join-code');
        ctx.listen(code, 'input', () => {
            code.setCustomValidity('');
            if (/\D/.test(code.value)) code.value = code.value.replace(/\D/g, '');
        });
        // Strip separators before maxlength truncates a pasted room code.
        ctx.listen(code, 'paste', event => {
            const text = event.clipboardData?.getData('text');
            if (!text || !/\D/.test(text)) return;
            event.preventDefault();
            const available = code.maxLength - code.value.length + code.selectionEnd - code.selectionStart;
            code.setRangeText(text.replace(/\D/g, '').slice(0, available), code.selectionStart, code.selectionEnd, 'end');
            code.setCustomValidity('');
        });
        ctx.listen(root, 'keydown', event => {
            if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented ||
                !event.target.matches('md-outlined-text-field, #room-join-code')) return;
            event.preventDefault();
            if (!event.repeat && !event.target.disabled) event.target.closest('form').requestSubmit();
        });
        const doc = root.ownerDocument;
        ctx.listen(doc.defaultView, 'pagehide', discardCopy);
        ctx.signal.addEventListener('abort', discardCopy, { once: true });
        ctx.listen(doc, 'click', event => {
            const panel = slot('room-bind');
            if (panel.inert || busy) return;
            const path = event.composedPath();
            if (!path.includes(panel) && !path.includes(find('[data-action="bind"]'))) setBinding(false);
        }, { capture: true });
        ctx.listen(doc, 'keydown', event => {
            if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || busy ||
                doc.querySelector('md-dialog[open], md-menu[open]')) return;
            if (slot('room-bind').dataset.open === 'true') {
                event.preventDefault();
                setBinding(false);
            } else if (slot('setup-action-bar').dataset.joining === 'true') {
                event.preventDefault();
                setJoining(false);
            }
        }, { capture: true });
        ctx.subscribe('room', s => s, render);
        ctx.subscribe('pool', s => s, renderPool);
        ctx.subscribe('shell', s => s.mode === 'room' && (s.viewport === 'desktop' || s.libraryOpen), visible => {
            if (visible) return;
            qualityMenu?.abort();
            setBinding(false, false);
            setJoining(false, false);
        });
        ctx.interval(tick, 1000);
    }
    return { mount, render };
}
