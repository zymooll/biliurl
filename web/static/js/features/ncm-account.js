import { createQrDisclosure } from '../shell.js';
import { safeImageUrl } from '../core/dom.js';
import { morphIcon, pulseIcon } from '../core/icon-motion.js';

const icon = name => `<svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

export function createFeature(ctx) {
    const { store, signal, root, overlays, sessionStorage } = ctx;
    const api = ctx.api.ncmAccount;
    const find = selector => root.querySelector(selector);
    const methods = () => root.querySelectorAll('md-filter-chip[data-method]');
    const account = () => store.get('ncmAccount');
    const epoch = store.get('admin').epoch;
    const active = () => !signal.aborted && store.get('admin').epoch === epoch &&
        store.get('admin').status === 'unlocked';
    const toast = (message, type = 'success') => overlays.toast.show(message, type, { signal });
    const cooldownKey = 'ncm_sms_deadline';
    let deadline = Number(sessionStorage.get(cooldownKey)) || 0;
    let serial = 0;
    let qr, drawer, formMotion, cancelTick, sending = false, busy = false;

    function render() {
        const { status, user, error } = account();
        const line = find('.account-status');
        const changed = line.dataset.account && line.dataset.account !== status;
        root.dataset.account = line.dataset.account = status;
        line.textContent = user ? '已登录' :
            error || ({ checking: '正在检查网易云账号…', guest: '未登录网易云账号，请选择登录方式',
                expired: '网易云登录已失效，请重新登录' })[status];
        const row = find('.account-row');
        row.hidden = row.inert = !user;
        if (changed) {
            line.animate?.({ opacity: [0.4, 1] }, 180);
            if (user) row.animate?.({ opacity: [0, 1], translate: ['0 4px', '0 0'] }, 220);
        }
        find('.account-row__name').textContent = user?.name || '';
        find('.account-row__meta').textContent = user?.uid ? 'UID ' + user.uid : '';
        const avatar = find('.account-row__avatar');
        if (user?.face) {
            if (avatar.getAttribute('src') !== user.face) {
                avatar.hidden = false;
                avatar.src = user.face;
            }
        } else {
            avatar.hidden = true;
            avatar.removeAttribute('src');
        }
        find('[data-logout]').hidden = !user;
        const refresh = find('[data-info]');
        const failed = status === 'error';
        if (refresh.hasAttribute('data-retry') !== failed) {
            refresh.toggleAttribute('data-retry', failed);
            const label = refresh.querySelector('[data-label]');
            label.textContent = failed ? '重试' : '刷新状态';
            label.animate?.({ opacity: [0.4, 1] }, 160);
        }
    }

    async function info() {
        if (!active()) return;
        const request = ++serial;
        const wasLoggedIn = account().status === 'authenticated';
        let data;
        try {
            data = await api.info({ signal });
        } catch (error) {
            if (active() && request === serial) store.update('ncmAccount', {
                status: 'error', error: '账号检查失败，请重试', user: null
            });
            return;
        }
        if (!active() || request !== serial) return;
        const user = data.code === 200 && (data.profile || data.account) ? {
            name: data.profile?.nickname || '网易云用户', uid: data.account?.id || data.profile?.userId,
            face: safeImageUrl(data.profile?.avatarUrl)
        } : null;
        store.update('ncmAccount', { user, status: user ? 'authenticated' : wasLoggedIn ? 'expired' : 'guest', error: null });
        return !!user;
    }

    function countdown() {
        const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        const button = find('[data-send]');
        button.disabled = sending || left > 0;
        const name = sending ? 'loader-circle' : left ? 'timer' : 'smartphone';
        if (button.dataset.icon !== name) {
            morphIcon(button, name, { preset: 'pop', slot: 'icon' });
            button.dataset.icon = name;
        }
        const label = button.querySelector('[data-label]');
        const text = sending ? '发送中…' : left ? left + ' 秒后重试' : '发送验证码';
        if (label.textContent !== text) {
            label.textContent = text;
            label.animate?.({ opacity: [0.65, 1] }, 160);
        }
        if (left && !cancelTick) cancelTick = ctx.interval(countdown, 1000);
        if (!left && cancelTick) {
            cancelTick();
            cancelTick = null;
            sessionStorage.remove(cooldownKey);
        }
    }

    function phone(form) {
        const value = form.querySelector('md-outlined-text-field[type="tel"]').value.trim();
        if (/^\d{11}$/.test(value)) return value;
        toast('请输入有效的 11 位手机号', 'error');
    }

    async function send() {
        if (!active() || sending || deadline > Date.now()) return;
        const number = phone(find('.login-form--sms'));
        if (!number) return;
        sending = true;
        countdown();
        try {
            await api.sendSms(number, { signal });
            if (!active()) return;
            deadline = Date.now() + 60000;
            sessionStorage.set(cooldownKey, deadline);
            toast('验证码已发送，请查收短信');
        } catch (error) {
            if (active()) toast(error.status === 429 ? '短信发送过于频繁，请稍后重试' : error.message, 'error');
        } finally {
            sending = false;
            if (active()) countdown();
        }
    }

    function setBusy(button, pending) {
        busy = button.disabled = pending;
        find('[data-info]').disabled = pending;
        for (const chip of methods()) chip.disabled = pending;
    }

    async function submit(button, action, message, form) {
        if (busy || !active()) return;
        if (form) pulseIcon(button, 'nudge-right');
        else if (button.hasAttribute('data-cookie')) pulseIcon(button, 'spin');
        setBusy(button, true);
        serial++;
        qr.close();
        try {
            await action();
            if (!active()) return;
            form?.reset();
            if (button.hasAttribute('data-logout')) {
                store.update('ncmAccount', { user: null, status: 'guest', error: null });
            }
            const ok = await info();
            if (active()) {
                if (form && !ok) toast('未能确认网易云登录状态，请检查账号', 'error');
                else toast(message);
            }
        } catch (error) {
            if (!active()) return;
            toast(error.status === 404 ? '未找到可刷新的网易云 Cookie' : error.message, 'error');
            if (error.status === 404) await info();
        } finally {
            if (active()) setBusy(button, false);
        }
    }

    function login(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('md-filled-button[type="submit"]');
        if (busy || button.disabled || !active()) return;
        const value = form.querySelector('[data-value]').value.trim();
        if (form.dataset.slot === 'cookie-login') {
            if (value.length < 10) return toast('请输入有效的 Cookie 字符串', 'error');
            return submit(button, () => api.importCookie(value, { signal }), 'Cookie 已导入', form);
        }
        const number = phone(form);
        if (!number) return;
        const sms = form.dataset.slot === 'sms-login';
        if (!value) return toast(sms ? '请输入验证码' : '请输入密码', 'error');
        return submit(button, () => sms ? api.verifySms(number, value, { signal }) :
            api.passwordLogin(number, value, { signal }), '网易云账号登录成功', form);
    }

    function showMethod(method = '') {
        const open = !!method;
        const changed = drawer.dataset.method !== method;
        if (changed) formMotion?.cancel();
        drawer.dataset.open = String(open);
        drawer.dataset.method = method;
        drawer.inert = !open;
        drawer.setAttribute('aria-hidden', String(!open));
        for (const chip of methods()) {
            chip.selected = chip.dataset.method === method;
            chip.setAttribute('aria-expanded', String(chip.selected));
        }
        for (const form of root.querySelectorAll('form')) {
            // Keep the last form laid out while the drawer animates closed.
            if (open) form.hidden = form.dataset.slot !== method + '-login';
            form.inert = !open || form.hidden;
        }
        if (open && changed) {
            const panel = find('#ncm-' + method);
            formMotion = panel.animate?.({ opacity: [0, 1], translate: ['0 8px', '0 0'] },
                { duration: 240, easing: 'cubic-bezier(.2, 0, 0, 1)' });
        }
        if (method === 'sms') countdown();
    }

    function select(chip) {
        if (busy || chip.disabled || !active()) return;
        chip.animate?.({ scale: [0.96, 1.02, 1] }, 220);
        const method = chip.dataset.method;
        if (method === 'qr') return qr.toggle();
        qr.close();
        showMethod(drawer.dataset.method === method ? '' : method);
    }

    function mount() {
        root.dataset.platform = 'ncm';
        root.classList.add('panel');
        root.innerHTML = `
            <header class="account-section__header">
                <h2>网易云音乐</h2>
                <div class="button-group">
                    <md-text-button type="button" data-cookie>${icon('refresh-cw')}刷新 Cookie</md-text-button>
                    <md-filled-tonal-button type="button" class="button--danger" data-logout hidden>${icon('log-out')}退出网易云</md-filled-tonal-button>
                </div>
            </header>
            <p class="account-status" data-slot="account-status" role="status"></p>
            <div class="account-row" data-slot="account-item" hidden inert>
                <img class="account-row__avatar" alt="" referrerpolicy="no-referrer" hidden>
                <div class="account-row__body">
                    <strong class="account-row__name"></strong>
                    <span class="account-row__meta"></span>
                </div>
            </div>
            <md-outlined-button type="button" data-info>${icon('refresh-cw')}<span data-label>刷新状态</span></md-outlined-button>
            <div class="contextual-group">
                <md-chip-set class="login-methods" data-slot="login-methods" aria-label="网易云登录方式">
                    <md-filter-chip label="扫码" data-method="qr" data-qr-trigger aria-controls="ncm-qr"></md-filter-chip>
                    <md-filter-chip label="短信" data-method="sms" aria-controls="ncm-sms"></md-filter-chip>
                    <md-filter-chip label="密码" data-method="password" aria-controls="ncm-password"></md-filter-chip>
                    <md-filter-chip label="Cookie" data-method="cookie" aria-controls="ncm-cookie"></md-filter-chip>
                </md-chip-set>
                <div class="contextual-drawer" data-open="false" aria-hidden="true" inert>
                    <div class="contextual-drawer__inner">
                        <div class="qr-login" id="ncm-qr" data-slot="qr-login" data-open="false" inert></div>
                        <form class="login-form login-form--sms" id="ncm-sms" data-slot="sms-login" method="post" hidden inert>
                            <md-outlined-text-field label="手机号" type="tel" maxlength="11" inputmode="numeric" autocomplete="tel"></md-outlined-text-field>
                            <md-outlined-text-field label="短信验证码" data-value maxlength="6" inputmode="numeric" autocomplete="one-time-code"></md-outlined-text-field>
                            <md-filled-tonal-button type="button" data-send data-icon="smartphone">${icon('smartphone')}<span data-label>发送验证码</span></md-filled-tonal-button>
                            <md-filled-button type="submit">${icon('arrow-right')}短信登录</md-filled-button>
                        </form>
                        <form class="login-form login-form--password" id="ncm-password" data-slot="password-login" method="post" hidden inert>
                            <md-outlined-text-field label="手机号" type="tel" maxlength="11" inputmode="numeric" autocomplete="username"></md-outlined-text-field>
                            <md-outlined-text-field label="网易云密码" type="password" data-value autocomplete="current-password"></md-outlined-text-field>
                            <md-filled-button type="submit">${icon('arrow-right')}密码登录</md-filled-button>
                        </form>
                        <form class="login-form login-form--cookie" id="ncm-cookie" data-slot="cookie-login" method="post" hidden inert>
                            <md-outlined-text-field label="完整的网易云 Cookie" type="textarea" rows="4" data-value autocomplete="off"
                                spellcheck="false" supporting-text="从浏览器开发者工具复制 Cookie，导入后立即刷新服务端缓存。"></md-outlined-text-field>
                            <md-filled-button type="submit">${icon('arrow-right')}导入 Cookie</md-filled-button>
                        </form>
                    </div>
                </div>
            </div>`;
        drawer = find('.contextual-drawer');
        qr = createQrDisclosure(ctx, {
            label: '网易云音乐', lifetime: 120000,
            async generate(signal) {
                const { unikey } = await api.qrKey({ signal });
                const { qrimg } = await api.qrCreate(unikey, { signal });
                return { key: unikey, image: qrimg };
            },
            check: api.qrCheck, states: { 801: 'waiting', 802: 'scanned', 803: 'success', 800: 'expired' },
            success: info
        });
        ctx.subscribe('ncmAccount', s => s, ctx.requestRender);
        ctx.listen(find('.account-row__avatar'), 'error', event => { event.currentTarget.hidden = true; });
        // A late QR close notification must not collapse a newly selected form.
        const panel = find('#ncm-qr');
        const observer = new MutationObserver(() => {
            if (panel.dataset.open === 'true') showMethod('qr');
            else if (drawer.dataset.method === 'qr') showMethod();
        });
        observer.observe(panel, { attributeFilter: ['data-open'] });
        ctx.onDispose(() => {
            observer.disconnect();
            formMotion?.cancel();
        });
        showMethod();
        for (const chip of methods()) ctx.listen(chip, 'click', () => select(chip));
        for (const form of root.querySelectorAll('form')) {
            const button = form.querySelector('md-filled-button[type="submit"]');
            ctx.listen(form, 'submit', login);
            ctx.listen(form, 'keydown', event => {
                if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented ||
                    !event.target.matches('md-outlined-text-field:not([type="textarea"])')) return;
                event.preventDefault();
                if (!event.repeat && !event.target.disabled && !button.disabled && !busy) form.requestSubmit();
            });
        }
        ctx.listen(find('[data-send]'), 'click', send);
        ctx.listen(find('[data-info]'), 'click', event => {
            if (busy || !active()) return;
            pulseIcon(event.currentTarget, 'spin');
            return info();
        });
        ctx.listen(find('[data-cookie]'), 'click', event =>
            submit(event.currentTarget, () => api.refreshCookie({ signal }), 'Cookie 缓存已刷新'));
        ctx.listen(find('[data-logout]'), 'click', async event => {
            const button = event.currentTarget;
            pulseIcon(button, 'nudge-right');
            if (await overlays.dialog.confirm({ tone: 'danger', title: '退出网易云', message: '确定退出服务端的网易云音乐账号吗？', accept: '退出', signal })) {
                return submit(button, () => api.logout({ signal }), '已退出网易云账号');
            }
        });
        ctx.listen(root.ownerDocument, 'visibilitychange', countdown);
        ctx.subscribe('shell', s => s.mode, mode => {
            if (mode === 'login') return info();
            qr.close();
            showMethod();
            for (const form of root.querySelectorAll('form')) {
                form.reset();
                form.hidden = true;
            }
        }, { immediate: true });
        countdown();
    }
    return { mount, render };
}
