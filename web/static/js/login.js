import { createStorage } from './core/storage.js';
import { createApi } from './api/index.js';
import { morphIcon } from './core/icon-motion.js';
import { bindAppearance } from './shell.js';

const local = createStorage();
const session = createStorage('sessionStorage');
const { auth } = createApi();
const form = document.getElementById('loginForm');
const input = document.getElementById('password');
const button = document.getElementById('submitBtn');
const text = document.getElementById('btnText');
const icon = button.querySelector('svg');
const message = document.getElementById('errorMessage');
let loaderFade;

bindAppearance(document, local);
input.focus();

function showError(value) {
    message.textContent = value;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
}

function showLoader(visible) {
    const { opacity, transform } = getComputedStyle(icon);
    const from = icon.hasAttribute('hidden') ? 0 : opacity;
    loaderFade?.cancel();
    icon.style.transform = visible ? '' : transform;
    icon.style.opacity = visible ? '' : '0';
    icon.removeAttribute('hidden');
    const fade = loaderFade = icon.animate?.([{ opacity: from }, { opacity: Number(visible) }], {
        duration: 140, easing: 'ease-out'
    });
    if (!fade) {
        icon.toggleAttribute('hidden', !visible);
        return;
    }
    fade.onfinish = () => {
        if (fade !== loaderFade) return;
        loaderFade = null;
        if (!visible) icon.setAttribute('hidden', '');
    };
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    const password = input.value.trim();
    if (!password) return showError('请输入访问密码');
    message.textContent = '';
    input.removeAttribute('aria-invalid');
    button.disabled = input.disabled = true;
    button.setAttribute('aria-busy', 'true');
    text.textContent = '验证中…';
    showLoader(true);
    icon.classList.add('loader');
    try {
        const data = await auth.verify(password);
        local.remove('access_hash');
        if (data.token) session.set('access_token', data.token);
        else session.remove('access_token');
        input.value = '';
        text.textContent = '验证成功';
        // Keep the current spin angle on the retiring SVG only.
        const { transform, opacity } = getComputedStyle(icon);
        loaderFade?.cancel();
        loaderFade = null;
        icon.classList.remove('loader');
        Object.assign(icon.style, { transform, opacity });
        morphIcon(icon, 'check', { preset: 'copy' });
        setTimeout(() => location.assign('/'), 400);
    } catch (error) {
        button.disabled = input.disabled = false;
        showLoader(false);
        text.textContent = '进入系统';
        if (error.status === 401) input.value = '';
        showError(error.status === 429 ? '尝试过于频繁，请稍后再试' : error.message || '验证失败，请重试');
    } finally {
        button.removeAttribute('aria-busy');
        icon.classList.remove('loader');
    }
});
