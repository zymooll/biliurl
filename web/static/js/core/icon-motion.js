const morphs = new WeakMap();
const pulses = new WeakMap();
const upgraded = new WeakMap();
const noop = () => {};
const svgNS = 'http://www.w3.org/2000/svg';
const ease = 'cubic-bezier(.3,0,.2,1)';
const handoff = 48;

// Duration, rotation, compressed scale, overshoot, vertical travel.
const presets = {
    'play-pause': [320, 32, .72, 1.10, 0],
    theme: [360, 60, .65, 1.12, 2],
    mode: [320, 45, .68, 1.11, 0],
    lock: [280, 0, .84, 1.08, 2],
    search: [260, 90, .75, 1.06, 0],
    copy: [300, 0, .55, 1.16, 0],
    pop: [240, 0, .80, 1.08, 0]
};

function iconIn(target) {
    // A caller may keep passing the original SVG after its layer has retired.
    if (target?.matches('svg, .icon-morph')) return upgraded.get(target) ?? target;
    return target?.querySelector('.icon-morph, svg.icon') ?? target?.querySelector('svg');
}

const hrefOf = layer => layer.querySelector('use')?.getAttribute('href');
const findLayer = (host, href) => [...host.children].find(layer => hrefOf(layer) === href);

function resolveHref(name, current, doc) {
    if (typeof name !== 'string') return;
    const match = /^(?:([^#]*)#i-|i-)?(\w[\w-]*)$/.exec(name);
    if (!match) return;
    const [, path, id] = match;
    if (path) {
        try {
            const url = new URL(path, doc.baseURI);
            if (url.origin !== doc.location.origin || !/^https?:$/.test(url.protocol)) return;
        } catch { return; }
    }
    // A fragment inherits the sprite of the original SVG, including on the login page.
    return (path || current.split('#')[0]) + '#i-' + id;
}

function upgrade(svg, existing) {
    const host = existing ?? svg.ownerDocument.createElement('span');
    host.classList.add('icon', 'icon-morph', ...svg.classList);
    host.setAttribute('aria-hidden', 'true');
    if (svg.id && !host.id) {
        host.id = svg.id;
        svg.removeAttribute('id');
    }
    if (svg.hasAttribute('slot')) {
        host.slot = svg.slot;
        svg.removeAttribute('slot');
    }
    Object.assign(host.style, {
        display: 'inline-grid', placeItems: 'center', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)',
        lineHeight: '0', verticalAlign: 'middle'
    });
    svg.setAttribute('class', 'icon icon-morph__layer');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    Object.assign(svg.style, {
        gridArea: '1 / 1', display: 'block', width: '100%', height: '100%', margin: '0',
        transformBox: 'border-box', transformOrigin: '50% 50%'
    });
    if (!existing) {
        svg.replaceWith(host);
        host.append(svg);
    }
    upgraded.set(svg, host);
    return host;
}

function newLayer(host, href) {
    const svg = host.firstElementChild.cloneNode(false);
    svg.removeAttribute('id');
    // A loader can hand off its live frame to the outgoing layer.
    svg.style.removeProperty('transform');
    svg.style.removeProperty('opacity');
    const use = host.ownerDocument.createElementNS(svgNS, 'use');
    // Only initialize detached nodes. A visible layer keeps its reference for its entire life.
    use.setAttributeNS(null, 'href', href);
    svg.append(use);
    return svg;
}

function removeLayer(layer) {
    pulses.get(layer)?.stop();
    layer.remove();
}

function settle(host, state) {
    state.cancel?.();
    state.cancel = null;
    morphs.delete(host);
    if (!host.firstElementChild) return;
    const href = state.target.href;
    const keep = findLayer(host, href) ?? newLayer(host, href);
    for (const layer of [...host.children]) if (layer !== keep) removeLayer(layer);
    if (keep.parentNode !== host) host.append(keep);
}

// SVG x/y do not reposition the outermost viewport. Inherit them on the
// glyph so directional feedback never moves the grid cell or its pivot.
function moveGlyph(layer) {
    const use = layer.querySelector('use');
    if (use) Object.assign(use.style, { x: 'inherit', y: 'inherit' });
    return Boolean(use);
}

function sample(layer, lift) {
    const style = layer.ownerDocument.defaultView.getComputedStyle(layer);
    const frame = { opacity: Number(style.opacity), transform: style.transform };
    if (lift) frame.y = style.y;
    return frame;
}

// Both layers start in the same rendering update. Invalidate callbacks before cancelling.
function animatePair(outgoing, incoming, outFrames, inFrames, duration, done) {
    const view = outgoing.ownerDocument.defaultView;
    if (!outgoing.animate) {
        let frame;
        const start = view.performance.now();
        const tick = time => {
            const progress = Math.max(0, Math.min(1, (time - start) / duration));
            outgoing.style.opacity = outFrames[0].opacity * (1 - progress);
            incoming.style.opacity = inFrames[0].opacity * (1 - progress) + progress;
            if (progress < 1) frame = view.requestAnimationFrame(tick);
            else done();
        };
        tick(start);
        return () => {
            view.cancelAnimationFrame(frame);
            outgoing.style.opacity = incoming.style.opacity = '';
        };
    }
    const options = { duration, fill: 'both' };
    const animations = [outgoing.animate(outFrames, options), incoming.animate(inFrames, options)];
    let active = true;
    const complete = () => { if (active) done(); };
    Promise.all(animations.map(animation => animation.finished)).then(complete, complete);
    return () => {
        active = false;
        for (const animation of animations) animation.cancel();
    };
}

function transition(host, state, elapsed = 0) {
    const { href, preset } = state.target;
    const incoming = findLayer(host, href);
    // New third targets share the current handoff deadline, even under constant input.
    if (state.handingOff && !incoming) return;
    const [duration, angle, scale, peak, lift] = presets[preset];
    const layers = [...host.children];
    const frames = new Map(layers.map(layer => [layer, sample(layer, lift)]));
    state.cancel?.();
    state.handingOff = false;

    if (!incoming && layers.length === 2) {
        const [weak, strong] = layers.sort((a, b) => frames.get(a).opacity - frames.get(b).opacity);
        const a = frames.get(weak), b = frames.get(strong);
        // Never discard a visible glyph to make space for a third one.
        if (a.opacity > 0) {
            state.handingOff = true;
            state.cancel = animatePair(weak, strong, [a, { ...a, opacity: 0 }], [b, { ...b, opacity: 1 }],
                handoff, () => {
                    removeLayer(weak);
                    if (!host.firstElementChild) return settle(host, state);
                    state.handingOff = false;
                    transition(host, state, handoff);
                });
            return;
        }
        removeLayer(weak);
    }

    const outgoing = incoming === host.firstElementChild ? host.lastElementChild : host.firstElementChild;
    const next = incoming ?? newLayer(host, href);
    const direction = /#i-(play|search|lock-keyhole)$/.test(href) ? -1 : 1;
    const pose = sign => ({
        opacity: 0, transform: `rotate(${angle * sign}deg) scale(${scale})`,
        ...(lift && { y: lift * sign + 'px' })
    });
    if (lift) {
        moveGlyph(outgoing);
        moveGlyph(next);
    }
    const exit = pose(direction);
    const enter = frames.get(next) ?? pose(-direction);
    if (!incoming) host.append(next);
    state.cancel = animatePair(outgoing, next, [
        { ...frames.get(outgoing), easing: ease },
        { ...exit, offset: .62 }, exit
    ], [
        { ...enter, easing: ease },
        { opacity: 1, transform: `scale(${peak})`, ...(lift && { y: '0px' }), offset: .62, easing: ease },
        { transform: 'scale(.985)', offset: .84, easing: ease },
        { opacity: 1, transform: 'none' }
    ], duration - elapsed, () => settle(host, state));
}

// The returned disposer only settles its own request. Re-rendering the same target is inert.
export function morphIcon(container, nextIcon, { preset = 'pop', slot, sizeClass, instant = false } = {}) {
    const icon = iconIn(container);
    if (!icon) return noop;
    let host = icon.closest('.icon-morph');
    const active = morphs.get(host);
    const current = active?.target.href ?? hrefOf(icon);
    if (!current) return noop;
    const href = resolveHref(nextIcon, current, icon.ownerDocument);
    if (!href) return noop;
    const svg = host?.firstElementChild ?? icon;
    if (!svg.matches('svg')) return noop;
    if (!host || !svg.classList.contains('icon-morph__layer')) host = upgrade(svg, host);
    if (slot !== undefined) {
        if (slot) host.slot = slot;
        else host.removeAttribute('slot');
    }
    if (sizeClass) host.classList.add(...sizeClass.split(/\s+/).filter(Boolean));
    if (current === href && (!instant || !active)) return active?.stop ?? noop;

    const state = active ?? {};
    const target = { href, preset: Object.hasOwn(presets, preset) ? preset : 'pop' };
    state.target = target;
    state.stop = () => {
        if (morphs.get(host)?.target === target) settle(host, state);
    };
    morphs.set(host, state);
    const view = host.ownerDocument.defaultView;
    if (instant || !view || (!host.firstElementChild.animate && !view.requestAnimationFrame)) state.stop();
    else transition(host, state);
    return state.stop;
}

const nudge = (x, y) => [240, { x: 3 * x + 'px', y: 3 * y + 'px' }, { x: -x + 'px', y: -y + 'px' }];
const feedback = {
    'nudge-left': nudge(-1, 0),
    'nudge-right': nudge(1, 0),
    'nudge-up': nudge(0, -1),
    'nudge-down': nudge(0, 1),
    shuffle: [300, { rotate: '-14deg', scale: '.90' }, { rotate: '10deg', scale: '1.10' }, { rotate: '-4deg' }],
    trash: [320, { rotate: '-10deg', y: '-2px' }, { rotate: '10deg' }, { rotate: '-6deg' }, { rotate: '3deg' }],
    spin: [420],
    pop: [240, { scale: '.90' }, { scale: '1.12' }]
};

// Individual transform properties let a pulse coexist with the layer's morph transform.
export function pulseIcon(target, kind = 'pop') {
    const icon = iconIn(target);
    if (!icon) return noop;
    const current = morphs.get(icon)?.target.href;
    const svg = icon.matches('svg') ? icon : (current && findLayer(icon, current)) || icon.lastElementChild;
    if (!svg?.matches('svg') || !svg.animate) return noop;
    const [duration, ...steps] = Object.hasOwn(feedback, kind) ? feedback[kind] : feedback.pop;
    const style = svg.ownerDocument.defaultView.getComputedStyle(svg);
    const start = { rotate: style.rotate, scale: style.scale };
    const end = { rotate: 'none', scale: 'none' };
    const previous = pulses.get(svg);
    const moves = Boolean(steps[0]?.y || previous?.moves);
    if (moves) {
        if (moveGlyph(svg)) {
            Object.assign(start, { x: style.x, y: style.y });
            Object.assign(end, { x: '0px', y: '0px' });
        } else {
            // Standalone path artwork has no nested sprite viewport.
            start.translate = style.translate;
            end.translate = 'none';
            for (const [i, { x = '0px', y, ...rest }] of steps.entries()) {
                if (y) steps[i] = { ...rest, translate: x + ' ' + y };
            }
        }
    }
    previous?.stop();
    if (kind === 'spin') {
        const turns = Math.round((parseFloat(start.rotate) || 0) / 360) + 1;
        end.rotate = turns * 360 + 'deg';
    }
    const frames = [start, ...steps, end].map(frame => ({ ...frame, easing: ease }));
    let animation = svg.animate(frames, { duration, fill: 'both' });
    const stop = () => {
        if (pulses.get(svg)?.stop !== stop) return;
        pulses.delete(svg);
        animation.cancel();
        animation = null;
    };
    pulses.set(svg, { stop, moves });
    animation.finished.then(stop, stop);
    return stop;
}
