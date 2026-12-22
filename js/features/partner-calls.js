(() => {
    const dates = new Intl.DateTimeFormat('zh-CN', { year:'numeric', month:'long', day:'numeric' });

    function durationLabel(value, fallback) {
        const parts = fallback.split(':').map(Number);
        const seconds = Number.isFinite(value) && value >= 0 ? Math.floor(value / 1000)
            : parts.reduce((total,part) => total * 60 + part, 0);
        const hours = Math.floor(seconds / 3600);
        const minutes = String(Math.floor(seconds / 60) % 60).padStart(2,'0');
        return (hours ? hours + ':' : '') + minutes + ':' + String(seconds % 60).padStart(2,'0');
    }

    function element(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text) node.textContent = text;
        return node;
    }

    function fromMessage(message) {
        const oldText = message.text || '';
        const clock = typeof message.callDetail === 'string' && /^\d+(?::\d{2}){1,2}$/.test(message.callDetail)
            ? message.callDetail : '';
        const disposition = message.callDisposition;
        const connected = disposition === 'answered' || Boolean(clock);
        let direction = message.callDirection;
        if (direction !== 'outgoing' && direction !== 'incoming') {
            if (disposition === 'busy' || /忙线中|错过了|的来电|的通话$/.test(oldText)) direction = 'outgoing';
            else if (/未接听|无法接听|拒绝了通话/.test(oldText)) direction = 'incoming';
            else direction = '';
        }
        const stamp = new Date(message.callStartedAt ?? message.timestamp);
        const hasDuration = Number.isFinite(message.callDurationMs) && message.callDurationMs >= 0 || Boolean(clock);
        return {
            date: Number.isFinite(+stamp) ? stamp : null,
            connected, direction,
            missed: !connected && direction === 'incoming' && disposition !== 'cancelled',
            result: connected && hasDuration ? durationLabel(message.callDurationMs,clock) : ''
        };
    }

    function open(container, person, desktop) {
        const page = element('section','partner-calls');
        const header = element('header','partner-calls-header');
        const title = element('h2','','最近通话');
        title.tabIndex = -1;
        const filters = element('div','partner-calls-filters');
        filters.setAttribute('role','group');
        filters.setAttribute('aria-label','筛选通话记录');
        const list = element('ul','partner-calls-list');
        const empty = element('p','partner-calls-empty');
        let missedOnly = false;

        for (const [label, missed] of [['所有', false],['未接来电', true]]) {
            const tab = element('button','',label);
            tab.type = 'button';
            tab.setAttribute('aria-pressed',String(missed === missedOnly));
            tab.onclick = () => {
                missedOnly = missed;
                for (const button of filters.children) button.setAttribute('aria-pressed',String(button === tab));
                render();
            };
            filters.append(tab);
        }
        header.append(title,filters);
        page.append(header,list,empty);
        container.partnerPhoneBack = () => { desktop(); return true; };
        container.replaceChildren(page);
        title.focus({preventScroll:true});

        function row(call, contact) {
            const item = element('li','partner-calls-row');
            item.toggleAttribute('data-unanswered',!call.connected);
            const face = element('span','partner-calls-avatar',Array.from(contact.name)[0]);
            face.setAttribute('aria-hidden','true');
            if (contact.avatar) {
                const portrait = element('img');
                portrait.alt = '';
                portrait.onload = () => face.replaceChildren(portrait);
                portrait.src = contact.avatar;
            }
            const identity = element('div','partner-calls-identity');
            identity.append(element('strong','partner-calls-name',contact.name));
            const meta = element('div','partner-calls-meta');
            if (call.direction) {
                const outbound = call.direction === 'outgoing';
                const direction = element('span','partner-calls-direction',outbound ? '↗' : '↙');
                direction.dataset.direction = call.direction;
                direction.setAttribute('role','img');
                direction.setAttribute('aria-label',outbound ? '呼出' : '呼入');
                meta.append(direction);
            }
            const date = element('time','partner-calls-date',call.date ? dates.format(call.date) : '时间未知');
            if (call.date) date.dateTime = call.date.toISOString();
            meta.append(date);
            identity.append(meta);
            item.append(face,identity);
            if (call.result) item.append(element('span','partner-calls-duration',call.result));
            return item;
        }

        function render() {
            const config = typeof settings === 'undefined' ? {} : settings;
            const contact = {name:config.myName || person.userName || '我', avatar:config.myAvatar};
            const calls = (window.XavierConversations?.callHistory(person.id) || []).map(fromMessage)
                .filter(call => !missedOnly || call.missed)
                .sort((a,b) => +(b.date || 0) - +(a.date || 0));
            list.replaceChildren(...calls.map(call => row(call,contact)));
            empty.hidden = calls.length > 0;
            empty.textContent = missedOnly ? '暂无未接来电' : '暂无通话记录';
        }

        render();
    }

    window.PartnerCalls = {open};
})();
