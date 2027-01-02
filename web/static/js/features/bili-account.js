import { safeImageUrl } from '../core/dom.js';
import { pulseIcon } from '../core/icon-motion.js';
import { createQrDisclosure } from '../shell.js';

const icon = name => `<svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

export function createFeature(ctx) {
    const { root, store, signal, overlays } = ctx;
    const api = ctx.api.biliAccount;
    const find = selector => root.querySelector(selector);
    const account = () => store.get('biliAccount');
    const epoch = store.get('admin').epoch;
    const active = () => !signal.aborted && store.get('admin').epoch === epoch &&
        store.get('admin').status === 'unlocked';
    let serial = 0;
    let qr;

    function render() {
        const { status, user, error } = account();
        const line = find('.account-status');
        const changed = line.dataset.account && line.dataset.account !== status;
        root.dataset.account = line.dataset.account = status;
        line.textContent = error || ({
            checking: '正在检查 B 站账号…', guest: '游客模式仍可点播，登录后可使用 1080P 和高码率。',
            expired: 'B 站登录已失效，请重新扫码', authenticated: '已登录'
        })[status];
        const row = find('.account-row');
        find('[data-logout]').hidden = row.hidden = row.inert = !user;
        if (changed) {
            line.animate?.({ opacity: [0.4, 1] }, 180);
            if (user) row.animate?.({ opacity: [0, 1], translate: ['0 4px', '0 0'] }, 220);
        }
        const img = find('img.account-row__avatar');
        find('.account-row__name').textContent = user?.name || '';
        find('.account-row__meta').textContent = user?.uid ? 'UID ' + user.uid : '';
        if (!user) {
            img.removeAttribute('src');
            return;
        }
        const level = find('[data-kind="level"]');
        level.hidden = !(user.level > 0);
        level.textContent = 'LV' + user.level;
        find('[data-kind="vip"]').hidden = !user.vip;
        if (!user.face) {
            img.hidden = true;
            img.removeAttribute('src');
        } else if (img.getAttribute('src') !== user.face) {
            img.hidden = false;
            img.src = user.face;
        }
    }

    async function info() {
        if (!active()) return;
        const request = ++serial;
        const previous = account().status;
        const refresh = find('[data-info]');
        refresh.disabled = true;
        try {
            const data = await api.info({ signal });
            if (!active() || serial !== request) return;
            if (data.error) throw new Error('检查失败');
            const user = data.logged_in ? {
                name: data.uname || 'B 站用户', uid: data.mid, face: safeImageUrl(data.face),
                level: Number(data.level || 0), vip: Number(data.vip_status) > 0
            } : null;
            store.update('biliAccount', { user, error: null,
                status: user ? 'authenticated' : previous === 'authenticated' ? 'expired' : 'guest' });
            return !!user;
        } catch (error) {
            if (active() && serial === request) store.update('biliAccount', {
                user: null, status: 'error', error: 'B 站账号检查失败，请刷新重试'
            });
        } finally {
            if (active() && serial === request) refresh.disabled = false;
        }
    }

    async function logout(event) {
        pulseIcon(event.currentTarget, 'nudge-right');
        const confirmed = await overlays.dialog.confirm({
            tone: 'danger', title: '退出哔哩哔哩', message: '确定退出服务端的哔哩哔哩账号吗？', accept: '退出', signal
        });
        if (!confirmed || !active()) return;
        qr.close();
        serial++;
        const buttons = root.querySelectorAll('md-text-button, md-filled-tonal-button, md-outlined-button, md-filled-button');
        for (const button of buttons) button.disabled = true;
        try {
            await api.logout({ signal });
            if (!active()) return;
            store.update('biliAccount', { user: null, status: 'guest', error: null });
            overlays.toast.show('已退出哔哩哔哩账号', 'success', { signal });
            await info();
        } catch (error) {
            if (active()) overlays.toast.show(error.message, 'error', { signal });
        } finally {
            if (active()) for (const button of buttons) button.disabled = false;
        }
    }

    function mount() {
        root.classList.add('panel');
        root.dataset.platform = 'bili';
        root.innerHTML = `
            <header class="account-section__header">
                <h2>哔哩哔哩</h2>
                <div class="button-group">
                    <md-text-button type="button" data-info>${icon('refresh-cw')}刷新状态</md-text-button>
                    <md-filled-tonal-button type="button" class="button--danger" data-logout hidden>${icon('log-out')}退出 B 站</md-filled-tonal-button>
                </div>
            </header>
            <p class="account-status" data-slot="account-status" role="status"></p>
            <div class="account-row" data-slot="account-item" hidden inert>
                <img alt="" class="account-row__avatar" referrerpolicy="no-referrer" hidden>
                <div class="account-row__body">
                    <strong class="account-row__name"></strong>
                    <span class="account-row__meta"></span>
                    <div class="account-row__badges">
                        <span class="badge" data-kind="level"></span>
                        <span class="badge" data-kind="vip">大会员</span>
                    </div>
                </div>
            </div>
            <div class="contextual-group">
                <md-filled-tonal-button type="button" data-qr-trigger aria-controls="bili-qr">
                    ${icon('qr-code')}扫码登录
                </md-filled-tonal-button>
                <div class="qr-login contextual-drawer" data-slot="qr-login" id="bili-qr"
                    data-open="false" aria-hidden="true" inert></div>
            </div>`;
        qr = createQrDisclosure(ctx, {
            label: '哔哩哔哩', lifetime: 180000,
            async generate(signal) {
                const { qr_key, qr_img } = await api.qr({ signal });
                return { key: qr_key, image: qr_img };
            },
            check: api.poll, states: { 86101: 'waiting', 86090: 'scanned', 0: 'success', 86038: 'expired' },
            success: info
        });
        // The shared QR controller creates the inner wrapper and owns data-open and inert.
        const drawer = find('#bili-qr');
        drawer.firstElementChild.classList.add('contextual-drawer__inner');
        const observer = new MutationObserver(() => drawer.setAttribute('aria-hidden', String(drawer.inert)));
        observer.observe(drawer, { attributeFilter: ['data-open'] });
        ctx.onDispose(() => observer.disconnect());
        ctx.listen(find('[data-info]'), 'click', event => {
            pulseIcon(event.currentTarget, 'spin');
            return info();
        });
        ctx.listen(find('[data-logout]'), 'click', logout);
        ctx.listen(find('[data-qr-trigger]'), 'click', event => {
            pulseIcon(event.currentTarget, 'pop');
            return qr.toggle(event);
        });
        ctx.listen(find('.account-row__avatar'), 'error', event => { event.currentTarget.hidden = true; });
        ctx.subscribe('biliAccount', s => s, ctx.requestRender);
        ctx.subscribe('shell', s => s.mode, mode => mode === 'login' ? info() : qr.close(), { immediate: true });
    }
    return { mount, render };
}
