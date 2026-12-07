import {
    eventSource,
    event_types,
    chat,
    addOneMessage,
    generateQuietPrompt,
    saveChatConditional,
    getContext,
    saveSettingsDebounced,
} from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';

const MODULE_NAME = 'human-delay';

const DEFAULTS = {
    enabled: true,
    delayMin: 4,
    delayMax: 18,
    typing: true,
    proactive: false,
    idleMinutes: 25,
    chance: 0.25,
};

let revealTimer = null;
let generating = false;
let lastActivity = Date.now();
let uiReady = false;

function getSettings() {
    if (!extension_settings[MODULE_NAME]) {
        extension_settings[MODULE_NAME] = { ...DEFAULTS };
    }
    for (const key of Object.keys(DEFAULTS)) {
        if (extension_settings[MODULE_NAME][key] === undefined) {
            extension_settings[MODULE_NAME][key] = DEFAULTS[key];
        }
    }
    return extension_settings[MODULE_NAME];
}

function findMessageEl(mesId) {
    if (mesId === null || mesId === undefined) return null;
    return document.querySelector(`#chat .mes[mesid="${mesId}"]`);
}

function hideLatestMessage() {
    const nodes = document.querySelectorAll('#chat .mes');
    if (!nodes.length) return null;
    const last = nodes[nodes.length - 1];
    if (last.classList.contains('is_user')) return null;
    const id = last.getAttribute('mesid');
    const el = findMessageEl(id);
    if (!el) return null;
    el.style.visibility = 'hidden';
    return id;
}

function revealMessage(id) {
    const el = findMessageEl(id);
    if (el) el.style.visibility = '';
}

function revealAll() {
    document.querySelectorAll('#chat .mes').forEach(el => {
        if (el.style.visibility === 'hidden') el.style.visibility = '';
    });
}

function showTyping() {
    hideTyping();
    const el = document.createElement('div');
    el.className = 'hd-typing';
    el.innerHTML = '<span class="hd-dot"></span><span class="hd-dot"></span><span class="hd-dot"></span>';
    el.setAttribute('aria-label', '对方正在输入');
    document.body.appendChild(el);
}

function hideTyping() {
    document.querySelectorAll('.hd-typing').forEach(el => el.remove());
}

function randomHold() {
    const s = getSettings();
    const min = Math.max(0, Number(s.delayMin) || 0);
    const max = Math.max(min, Number(s.delayMax) || min);
    return Math.round((min + Math.random() * (max - min)) * 1000);
}

function cleanText(raw) {
    if (!raw) return '';
    let text = String(raw).trim();
    text = text.replace(/<think[\s\S]*?<\/think>/gi, '').trim();
    text = text.replace(/\*[^*]*\*/g, ' ').trim();
    text = text.replace(/（[^）]*）|\([^)]*\)/g, ' ').trim();
    text = text.split('\n')[0].trim();
    text = text.replace(/^["'“”‘’「」『』【】]+/, '').replace(/["'“”‘’「」『』【】]+$/, '').trim();
    text = text.replace(/\s{2,}/g, ' ');
    if (text.length > 40) text = text.slice(0, 40);
    return text;
}

async function sendProactive(force = false) {
    const s = getSettings();
    if (!s.proactive && !force) return;
    if (generating) return;
    const ctx = getContext();
    if (ctx.groupId) return;
    if (ctx.characterId === undefined || ctx.characterId === null || ctx.characterId === '') return;

    const prompt = '（现在对方已经安静了一会儿，没有人说话。这是你主动发出的消息，不是回复。以你的身份，用一句话主动关心对方，不超过 15 个字。只输出这句话本身，不要引号、不要括号、不要动作或场景描写、不要解释。）';
    let output = '';
    try {
        output = await generateQuietPrompt({ quietPrompt: prompt, removeReasoning: true });
    } catch (error) {
        console.warn('[human-delay] 主动消息生成失败', error);
        return;
    }
    const text = cleanText(output);
    if (!text) return;

    const message = {
        name: ctx.name2,
        is_user: false,
        mes: text,
        send_date: new Date().toISOString(),
        extra: { api: 'manual', model: 'human-delay' },
    };
    chat.push(message);
    addOneMessage(message);
    lastActivity = Date.now();
    try {
        await saveChatConditional();
    } catch (error) {
        console.warn('[human-delay] 保存聊天失败', error);
    }
}

eventSource.on(event_types.MESSAGE_SENT, () => {
    lastActivity = Date.now();
});

eventSource.on(event_types.MESSAGE_RECEIVED, () => {
    lastActivity = Date.now();
    const s = getSettings();
    if (!s.enabled) return;
    const id = hideLatestMessage();
    if (id === null) return;
    if (s.typing) showTyping();
    clearTimeout(revealTimer);
    const hold = randomHold();
    revealTimer = setTimeout(() => {
        revealMessage(id);
        hideTyping();
    }, hold);
});

eventSource.on(event_types.GENERATION_STARTED, () => {
    generating = true;
    lastActivity = Date.now();
});

eventSource.on(event_types.GENERATION_ENDED, () => {
    generating = false;
    lastActivity = Date.now();
});

eventSource.on(event_types.CHAT_CHANGED, () => {
    clearTimeout(revealTimer);
    hideTyping();
    revealAll();
});

setInterval(() => {
    const s = getSettings();
    if (!s.proactive) return;
    if (document.visibilityState !== 'visible') return;
    if (generating) return;
    const idleMs = Math.max(1, Number(s.idleMinutes) || 25) * 60000;
    if (Date.now() - lastActivity < idleMs) return;
    if (Math.random() > (Number(s.chance) || 0.25)) return;
    sendProactive();
}, 60000);

function buildRow(labelText, control) {
    const row = document.createElement('label');
    row.className = 'hd-row';
    const span = document.createElement('span');
    span.textContent = labelText;
    row.append(span, control);
    return row;
}

function addUI() {
    if (uiReady) return;
    const host = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (!host) return;
    uiReady = true;
    const s = getSettings();

    const panel = document.createElement('div');
    panel.className = 'hd-panel';

    const title = document.createElement('h4');
    title.textContent = '真人节奏 · 延迟回复';
    panel.appendChild(title);

    const enable = document.createElement('input');
    enable.type = 'checkbox';
    enable.checked = !!s.enabled;
    enable.addEventListener('change', () => {
        s.enabled = enable.checked;
        if (!s.enabled) {
            clearTimeout(revealTimer);
            hideTyping();
            revealAll();
        }
        saveSettingsDebounced();
    });
    panel.appendChild(buildRow('启用延迟（她不会秒回）', enable));

    const typingToggle = document.createElement('input');
    typingToggle.type = 'checkbox';
    typingToggle.checked = !!s.typing;
    typingToggle.addEventListener('change', () => {
        s.typing = typingToggle.checked;
        saveSettingsDebounced();
    });
    panel.appendChild(buildRow('显示“正在输入”气泡', typingToggle));

    const makeNumber = (key, min, max) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = String(min);
        input.max = String(max);
        input.value = String(s[key]);
        input.className = 'hd-num';
        input.addEventListener('change', () => {
            let value = Number(input.value);
            if (!Number.isFinite(value)) value = DEFAULTS[key];
            value = Math.min(max, Math.max(min, value));
            input.value = String(value);
            s[key] = value;
            if (s.delayMax < s.delayMin) {
                s.delayMax = s.delayMin;
                maxInput.value = String(s.delayMax);
            }
            saveSettingsDebounced();
        });
        return input;
    };

    const minInput = makeNumber('delayMin', 0, 300);
    const maxInput = makeNumber('delayMax', 0, 300);
    panel.appendChild(buildRow('最短等待（秒）', minInput));
    panel.appendChild(buildRow('最长等待（秒）', maxInput));

    const proactiveToggle = document.createElement('input');
    proactiveToggle.type = 'checkbox';
    proactiveToggle.checked = !!s.proactive;
    proactiveToggle.addEventListener('change', () => {
        s.proactive = proactiveToggle.checked;
        saveSettingsDebounced();
    });
    panel.appendChild(buildRow('允许她偶尔主动找你', proactiveToggle));

    const idleInput = makeNumber('idleMinutes', 1, 720);
    panel.appendChild(buildRow('安静多少分钟后才可能主动（分钟）', idleInput));

    const chanceInput = document.createElement('input');
    chanceInput.type = 'number';
    chanceInput.min = '0';
    chanceInput.max = '100';
    chanceInput.className = 'hd-num';
    chanceInput.value = String(Math.round((Number(s.chance) || 0.25) * 100));
    chanceInput.addEventListener('change', () => {
        let pct = Number(chanceInput.value);
        if (!Number.isFinite(pct)) pct = 25;
        pct = Math.min(100, Math.max(0, pct));
        chanceInput.value = String(pct);
        s.chance = pct / 100;
        saveSettingsDebounced();
    });
    panel.appendChild(buildRow('每分钟触发概率（%）', chanceInput));

    const testButton = document.createElement('button');
    testButton.type = 'button';
    testButton.className = 'menu_button hd-test';
    testButton.textContent = '现在让她主动说一句';
    testButton.addEventListener('click', () => sendProactive(true));
    panel.appendChild(testButton);

    const hint = document.createElement('p');
    hint.className = 'hd-hint';
    hint.textContent = '延迟只影响“消息显示出来的时间”，生成仍在后台完成；如果模型本身很慢，等待时间会以两者中较长的那个为准。';
    panel.appendChild(hint);

    host.appendChild(panel);
}

eventSource.on(event_types.EXTENSIONS_FIRST_LOAD, addUI);
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', addUI);
} else {
    addUI();
}
