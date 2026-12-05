(function () {
    'use strict';

    const styles = ['standard', 'rounded', 'rounded-large', 'square'];
    const repairCss = `html body .message-reaction-anchor > .message-reaction-badge {
  z-index: 8 !important;
}

html body .message-reaction-anchor:has(> .message-reaction-badge) > .message {
  isolation: isolate;
  z-index: 0 !important;
}`;

    const byId = id => document.getElementById(id);
    const sampleIds = ['sticker-bubble-received', 'sticker-bubble-sent'];
    const previewPairs = [['😄', '🥰'], ['😂', '❤️'], ['✨', '👀']];
    let previewIndex = 0;

    function selectedStyle() {
        return styles.includes(settings.bubbleStyle) ? settings.bubbleStyle : 'standard';
    }

    function styleKey() {
        const style = selectedStyle();
        // Adding the suggested layer fix should keep the same saved height.
        const css = String(settings.customBubbleCss || '').replace(/\r\n/g, '\n').split(repairCss).join('').trim();
        if (!css) return style;
        let hash = 2166136261;
        for (let i = 0; i < css.length; i++) {
            hash = Math.imul(hash ^ css.charCodeAt(i), 16777619);
        }
        return `${style}:${(hash >>> 0).toString(36)}`;
    }

    function normalize(value) {
        const number = Number(value);
        return Number.isFinite(number) ? Math.max(-16, Math.min(24, Math.round(number))) : 0;
    }

    function applyHeight(offset) {
        const root = document.documentElement;
        root.toggleAttribute('data-reaction-height-adjusted', offset !== 0);
        if (offset) root.style.setProperty('--reaction-height-offset', `${offset}px`);
        else root.style.removeProperty('--reaction-height-offset');

        const slider = byId('sticker-bubble-height');
        if (slider) slider.value = String(offset);
        const output = byId('sticker-bubble-height-value');
        if (output) output.textContent = offset ? `${offset > 0 ? '+' : ''}${offset}px` : '默认';
        const reset = byId('sticker-bubble-reset');
        if (reset) reset.disabled = !offset;
    }

    function sync() {
        applyHeight(normalize(settings.reactionHeightByBubble?.[styleKey()]));
        for (const id of sampleIds) {
            const bubble = byId(id);
            if (!bubble) continue;
            bubble.classList.remove(...styles);
            bubble.classList.add(selectedStyle());
        }
    }

    function saveHeight(value) {
        const offset = normalize(value);
        const key = styleKey();
        const heights = { ...settings.reactionHeightByBubble };
        if (offset) heights[key] = offset;
        else delete heights[key];
        settings.reactionHeightByBubble = heights;
        applyHeight(offset);
        throttledSaveData();
    }

    function openPreview() {
        sync();
        sampleIds.forEach((id, index) => {
            const anchor = byId(id)?.parentElement;
            if (!anchor) return;
            anchor.querySelector('.message-reaction-badge')?.remove();
            window.MessageReactions?.renderBadges(anchor, {
                reaction: { by: index ? 'partner' : 'user', value: previewPairs[previewIndex][index] }
            });
        });
    }

    async function copyRepair() {
        try {
            await navigator.clipboard.writeText(repairCss);
        } catch {
            const box = byId('sticker-repair-code');
            box.hidden = false;
            box.value = repairCss;
            box.focus();
            box.select();
            let copied = false;
            try { copied = document.execCommand('copy'); } catch {}
            if (!copied) {
                showNotification('请手动复制已选中的 CSS', 'info');
                return;
            }
            box.hidden = true;
            byId('sticker-repair-copy').focus();
        }
        showNotification('已复制', 'success');
    }

    function init() {
        const slider = byId('sticker-bubble-height');
        if (!slider) return;
        slider.addEventListener('input', () => applyHeight(normalize(slider.value)));
        slider.addEventListener('change', () => saveHeight(slider.value));
        byId('sticker-bubble-reset').addEventListener('click', () => saveHeight(0));
        byId('sticker-repair-copy').addEventListener('click', copyRepair);

        byId('sticker-bubble-pick').addEventListener('click', () => {
            previewIndex = (previewIndex + 1) % previewPairs.length;
            openPreview();
        });
        openPreview();
    }

    window.StickerBubble = { sync, openPreview };
    document.addEventListener('DOMContentLoaded', init, { once: true });
})();
