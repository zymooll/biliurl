import { morphIcon, pulseIcon } from '../core/icon-motion.js';

export function createFeature(ctx) {
    const { root, store, adminSession, overlays, signal } = ctx;
    const find = selector => root.querySelector(selector);
    const admin = () => store.get('admin');
    const visible = () => store.get('shell').mode === 'login';
    const notify = message => overlays.toast.show(message, 'success', { signal });
    let confirmation;
    let wasUnlocked;

    function expand(open) {
        const trigger = find('.disclosure__trigger');
        const content = find('#password-content');
        if (!open && content.contains(root.ownerDocument.activeElement)) trigger.focus();
        trigger.setAttribute('aria-expanded', String(open));
        content.dataset.open = find('.disclosure').dataset.open = String(open);
        content.inert = !open;
        content.setAttribute('aria-hidden', String(!open));
        if (!open) {
            confirmation?.abort();
            find('.password-change__body').reset();
            find('.pwd-change-result').textContent = '';
        }
    }

    function render() {
        const { status, error, epoch } = admin();
        const unlocked = status === 'unlocked';
        const pending = status === 'checking' || status === 'unlocking';
        const input = find('#admin-password');
        root.dataset.admin = status;
        const lock = find('.admin-lock');
        lock.hidden = lock.inert = unlocked;
        lock.setAttribute('aria-busy', String(pending));
        find('[data-privileged]').hidden = find('[data-privileged]').inert = !unlocked;
        if (unlocked !== wasUnlocked) {
            // Move the same icon into the newly visible panel after updating access.
            const icon = find('[data-slot="admin-lock-icon"]');
            const target = unlocked ? find('.admin-toolbar h2') : lock;
            if (icon.parentElement !== target) target.prepend(icon);
            morphIcon(icon, unlocked ? 'lock-keyhole-open' : 'lock-keyhole', {
                preset: 'lock', sizeClass: unlocked ? '' : 'icon--lg', instant: wasUnlocked === undefined
            });
            wasUnlocked = unlocked;
        }
        find('.admin-lock__error').textContent = status === 'expired'
            ? '管理员会话已过期，请重新输入管理密码。' : error || '';
        const unlock = find('[data-unlock]');
        const label = unlock.querySelector('[data-label]');
        const text = pending ? (status === 'checking' ? '检查中…' : '验证中…') : '解锁登录管理';
        if (unlock.disabled !== pending) {
            morphIcon(unlock, pending ? 'loader-circle' : 'arrow-right', {
                preset: 'pop', slot: 'icon', instant: unlocked
            });
        }
        input.disabled = unlock.disabled = pending;
        if (label.textContent !== text) {
            label.textContent = text;
            if (!unlocked) label.animate?.({ opacity: [0.4, 1] }, 180);
        }
        if (unlocked) {
            input.value = '';
            find('.pwd-change-result').textContent = error || '';
            ctx.gateRendered(epoch);
        } else {
            expand(false);
            if (visible() && !pending) input.focus();
        }
    }

    async function change(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('md-filled-button[type="submit"]');
        if (button.disabled || admin().status !== 'unlocked') return;
        const currentPassword = find('#current-password').value.trim();
        const newPassword = find('#new-password').value.trim();
        const repeat = find('#repeat-password').value.trim();
        const result = find('.pwd-change-result');
        result.textContent = !currentPassword ? '请输入当前管理密码' :
            Array.from(newPassword).length < 6 ? '新密码至少 6 位' :
            newPassword !== repeat ? '两次输入的新密码不一致' :
            newPassword === currentPassword ? '新密码不能与当前密码相同' : '';
        if (result.textContent) return;
        pulseIcon(button, 'pop');
        const epoch = admin().epoch;
        const dialog = confirmation = new AbortController();
        button.disabled = true;
        try {
            const accepted = await overlays.dialog.confirm({
                title: '修改管理密码', message: '修改后所有管理会话将失效，需要用新密码重新解锁。VR 点歌不受影响。',
                accept: '确认修改', tone: 'danger', signal: dialog.signal
            });
            if (!accepted || dialog.signal.aborted || signal.aborted || admin().epoch !== epoch) return;
            if (await adminSession.changePassword({ currentPassword, newPassword }, { signal }) && !signal.aborted) {
                notify('密码已修改，请使用新密码重新解锁');
            }
        } finally {
            if (!signal.aborted) button.disabled = false;
            confirmation = undefined;
        }
    }

    function mount() {
        root.innerHTML = `
            <section class="admin-lock panel" data-slot="admin-lock">
                <span data-slot="admin-lock-icon" aria-hidden="true"><svg class="icon icon--lg" focusable="false"><use href="#i-lock-keyhole"/></svg></span>
                <h2>登录管理</h2>
                <p class="field__hint">输入管理密码即可管理音源账号。VR 点歌无需验证。</p>
                <form class="admin-lock__form" method="post">
                    <md-outlined-text-field type="password" id="admin-password" label="管理密码"
                        autocomplete="current-password" aria-describedby="admin-error"></md-outlined-text-field>
                    <p id="admin-error" class="admin-lock__error" data-slot="admin-unlock-error" role="alert"></p>
                    <md-filled-button type="submit" data-unlock>
                        <svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-arrow-right"/></svg><span data-label>解锁登录管理</span>
                    </md-filled-button>
                </form>
            </section>
            <div data-privileged hidden inert>
                <header class="admin-toolbar" data-slot="admin-toolbar">
                    <h2>账号与安全</h2>
                    <md-outlined-button type="button" data-logout data-action="logout">
                        <svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-log-out"/></svg>退出管理
                    </md-outlined-button>
                </header>
                <section class="password-change disclosure panel contextual-group" data-slot="password-change" data-open="false">
                    <button class="disclosure__trigger" aria-controls="password-content" aria-expanded="false" type="button">
                        <md-ripple></md-ripple>
                        <md-focus-ring></md-focus-ring>
                        修改管理密码<svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-chevron-down"/></svg>
                    </button>
                    <div class="disclosure__content contextual-drawer" id="password-content" data-open="false" aria-hidden="true" inert>
                        <div class="contextual-drawer__inner">
                            <form class="password-change__body" method="post">
                                <md-outlined-text-field type="password" id="current-password" label="当前密码"
                                    autocomplete="current-password"></md-outlined-text-field>
                                <md-outlined-text-field type="password" id="new-password" label="新密码（至少 6 位）"
                                    autocomplete="new-password"></md-outlined-text-field>
                                <md-outlined-text-field type="password" id="repeat-password" label="确认新密码"
                                    autocomplete="new-password"></md-outlined-text-field>
                                <p class="pwd-change-result" data-tone="error" role="alert"></p>
                                <md-filled-button type="submit">
                                    <svg slot="icon" class="icon" aria-hidden="true" focusable="false"><use href="#i-check"/></svg>保存新密码
                                </md-filled-button>
                            </form>
                        </div>
                    </div>
                </section>
            </div>`;
        ctx.onDispose(() => {
            ctx.revoke();
            confirmation?.abort();
            root.querySelector('[data-privileged]')?.remove();
        });
        for (const form of root.querySelectorAll('form')) {
            const button = form.querySelector('md-filled-button[type="submit"]');
            ctx.listen(form, 'keydown', event => {
                if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented ||
                    !event.target.matches('md-outlined-text-field')) return;
                event.preventDefault();
                if (!event.repeat && !event.target.disabled && !button.disabled) form.requestSubmit();
            });
        }
        ctx.listen(find('.admin-lock__form'), 'submit', async event => {
            event.preventDefault();
            const input = find('#admin-password');
            if (input.disabled) return;
            if (!input.value.trim()) {
                find('.admin-lock__error').textContent = '请输入管理密码';
                input.focus();
                return;
            }
            if (await adminSession.unlock(input.value.trim()) && !signal.aborted) {
                ctx.storage.remove('access_hash');
                notify('登录管理已解锁');
            } else if (!signal.aborted && visible()) input.select();
        });
        ctx.listen(find('[data-logout]'), 'click', async event => {
            pulseIcon(event.currentTarget, 'nudge-right');
            if (await adminSession.logout() && !signal.aborted) notify('已退出登录管理');
        });
        ctx.listen(find('.disclosure__trigger'), 'click', () => expand(find('#password-content').inert));
        ctx.listen(find('.password-change__body'), 'submit', change);
        ctx.listen(find('#password-content'), 'keydown', event => {
            if (event.key === 'Escape' && !event.isComposing) {
                event.preventDefault();
                expand(false);
            }
        });
        ctx.subscribe('admin', s => s, ctx.requestRender);
        ctx.subscribe('shell', s => s.mode, mode => {
            if (mode === 'login') ctx.requestRender();
            else {
                expand(false);
                find('#admin-password').value = '';
            }
        });
    }
    return { mount, render };
}
