(() => {
    'use strict';
    const sizes = [
        { key: 'location', title: '「你在哪里」卡片' },
        { key: 'sticker', title: '聊天表情包' },
        { key: 'photo', title: '聊天图片' }
    ];
    const min = 50;
    const max = 125;
    const defaultSize = 100;
    const root = document.documentElement;
    const controls = new Map();

    function sizeFor(value) {
        return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : defaultSize;
    }

    function apply(settings) {
        for (const {key} of sizes) {
            const size = sizeFor(settings.chatMediaSizes?.[key]);
            const control = controls.get(key);
            const property = '--chat-' + key + '-scale';
            if (size === defaultSize) root.style.removeProperty(property);
            else root.style.setProperty(property, String(size / 100));
            root.toggleAttribute('data-chat-' + key + '-scaled', size !== defaultSize);
            if (control) {
                control.input.value = size;
                control.value.textContent = size + '%';
            }
        }
    }

    function mount(getSettings, save) {
        const font = document.getElementById('font-size-slider');
        if (!font || controls.size) return;
        const section = document.createElement('div');
        section.className = 'chat-media-size-settings';
        for (const {key, title} of sizes) {
            const row = document.createElement('div');
            row.className = 'font-size-control chat-media-size-row';
            const label = document.createElement('label');
            label.className = 'font-size-label';
            label.textContent = title;
            const input = document.createElement('input');
            input.type = 'range';
            input.className = 'font-size-slider';
            input.id = 'chat-size-' + key;
            input.min = min;
            input.max = max;
            input.step = 5;
            label.htmlFor = input.id;
            const value = document.createElement('output');
            value.className = 'font-size-value';
            value.setAttribute('for', input.id);
            controls.set(key, {input, value});
            input.addEventListener('input', () => {
                const settings = getSettings();
                settings.chatMediaSizes = {...settings.chatMediaSizes, [key]:input.valueAsNumber};
                apply(settings);
            });
            input.addEventListener('change', save);
            row.append(label, input, value);
            section.append(row);
        }
        font.closest('.font-size-control').after(section);
        apply(getSettings());
    }

    window.ChatMediaSize = {mount, apply};
})();
