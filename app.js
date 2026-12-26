/* نسخة الويب: قراءة فقط. مفيش أي كتابة على Firestore من الصفحة دي — التعديل في تطبيق الأندرويد بس. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    doc,
    collection,
    onSnapshot,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getMessaging, getToken, isSupported } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getDoc, setDoc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const VAPID_PUBLIC = 'BO2cF3LMgaG3Qled4tvLGgRoYb6l4PI9kcURipQQBuqWok6slQDsIcamUlcNSLImdUZZBkdg-KUOrg-n0NpJ9rg';
const SENDER_URL = 'https://script.google.com/macros/s/AKfycbx2WKnIXeP432q4ydaeszghY4A_I6DwRNSw8WzDhPRAbkeLLmchvH5V2eMDrueNegegIQ/exec';

const appEl = document.getElementById('app');

const TABS = [
    { key: 'today', label: 'اليوم' },
    { key: 'keshf', label: 'الكشف' },
    { key: 'dist', label: 'توزيعة الكرينات' },
    { key: 'rests', label: 'راحات الكرينات' },
    { key: 'cranes', label: 'الكرينات' },
    { key: 'log', label: 'السجل' },
];

const STATE_NAME = { in: 'داخل', standby: 'تأمين', rest: 'راحة' };

const state = {
    ready: false,
    configured: Boolean(firebaseConfig.projectId) && !firebaseConfig.projectId.startsWith('PASTE'),
    team: [],
    cranes: [],
    days: {},
    settings: { appName: 'توزيع الورديات', dayTitle: '' },
    log: [],
    date: todayKey(),
    error: '',
    who: '',
    lastSync: 0,
    note: '',
    push: '',
    pushTried: false,
    gate: 'checking',
    gateError: '',
    code: '',
    uid: '',
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
};

try {
    state.who = localStorage.getItem('wardiya-who') || '';
} catch (error) {
    state.who = '';
}

function todayKey() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function shiftDate(key, delta) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function prettyDate(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d));
}

function dayData() {
    return state.days[state.date] || null;
}

function sheetOrdered() {
    return [...state.team].sort((a, b) => (a.sheet || 0) - (b.sheet || 0));
}

function memberName(id) {
    const member = state.team.find(item => item.id === id);
    return member ? member.name : id;
}

function craneName(id) {
    const crane = state.cranes.find(item => item.id === id);
    return crane ? crane.name : '';
}

function cranesOf(day, memberId) {
    const raw = day && day.cranes ? day.cranes[memberId] : undefined;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean);
    return typeof raw === 'string' && raw ? [raw] : [];
}

/* ---------------- كود الفريق: بيتسجل على المتصفح مرة واحدة، والمشاهدة بس ---------------- */

function codeScreen() {
    return `<section class="section">
        <h2>دخول المشاهدة</h2>
        <p class="hint">اكتب كود الفريق اللي حسن اداه لك. بيتسجل على المتصفح ده مرة واحدة، وبعدها بتشوف بس — مفيش أي تعديل من هنا.</p>
        <div class="card"><input id="gatecode" type="text" autocomplete="off" autocapitalize="characters" placeholder="كود الفريق" value="${state.code || ''}" /></div>
        ${state.gateError ? `<p class="hint">${state.gateError}</p>` : ''}
        <p class="hint"><button class="primary" id="gatego">دخول</button></p>
    </section>`;
}

async function submitCode() {
    const code = String(state.code || '').trim().toUpperCase();
    if (code.length < 6) { state.gateError = 'الكود قصير.'; render(); return; }
    state.gateError = '';
    render();
    try {
        const gateSnap = await getDoc(doc(db, 'gate', 'team'));
        const right = gateSnap.exists() ? String(gateSnap.data().code || '').trim().toUpperCase() : '';
        if (!right || code !== right) { state.gateError = 'الكود مش صح.'; render(); return; }
        await setDoc(doc(db, 'devices', state.uid), { code: right, memberId: '', at: serverTimestamp() });
        state.gate = 'ready';
        state.code = '';
        subscribe();
        render();
    } catch (error) {
        state.gateError = 'مامشيش: ' + ((error && error.code) || 'جرّب تاني');
        render();
    }
}

async function openGate() {
    const auth = getAuth();
    onAuthStateChanged(auth, async user => {
        if (!user) {
            try { await signInAnonymously(auth); } catch (error) { state.gate = 'error'; state.gateError = 'مفيش نت.'; render(); }
            return;
        }
        state.uid = user.uid;
        try {
            const dev = await getDoc(doc(db, 'devices', user.uid));
            if (dev.exists()) { state.gate = 'ready'; subscribe(); } else { state.gate = 'needCode'; }
        } catch (error) {
            state.gate = 'needCode';
        }
        render();
    });
}

/* ---------------- القراءة ---------------- */

function touched() {
    state.lastSync = Date.now();
}

function subscribe() {
    onSnapshot(doc(db, 'settings', 'main'), snap => {
        const data = snap.data() || {};
        state.settings = { appName: data.appName || 'توزيع الورديات', dayTitle: data.dayTitle || '' };
        state.ready = true;
        touched();
        render();
    }, error => fail(error));

    onSnapshot(collection(db, 'team'), snap => {
        state.team = snap.docs.map(item => ({ id: item.id, ...item.data() }));
        touched();
        render();
    }, error => fail(error));

    onSnapshot(collection(db, 'cranes'), snap => {
        state.cranes = snap.docs.map(item => ({ id: item.id, ...item.data() }));
        touched();
        render();
    }, error => fail(error));

    onSnapshot(collection(db, 'days'), snap => {
        const days = {};
        snap.docs.forEach(item => { days[item.id] = item.data(); });
        state.days = days;
        touched();
        render();
    }, error => fail(error));

    onSnapshot(collection(db, 'log'), snap => {
        state.log = snap.docs
            .map(item => ({ id: item.id, ...item.data() }))
            .sort((a, b) => (b.at?.seconds || 0) - (a.at?.seconds || 0))
            .slice(0, 40);
        touched();
        render();
    }, error => fail(error));
}

function fail() {
    state.error = 'مش قادر يقرأ البيانات دلوقتي. جرّب تحدّث الصفحة.';
    render();
}

/* ---------------- الهوية: للتمييز بس، مش بتكتب حاجة ---------------- */

function setWho(id) {
    state.who = id || '';
    try {
        if (state.who) localStorage.setItem('wardiya-who', state.who);
        else localStorage.removeItem('wardiya-who');
    } catch (error) {
        /* التخزين المحلي مقفول: الاسم للجلسة دي بس. */
    }
    render();
}

/* ---------------- الرسم ---------------- */

function route() {
    const hash = window.location.hash.replace(/^#\/?/, '');
    return hash || 'today';
}

function nav() {
    const current = route();
    return `<nav class="nav">${TABS.map(tab => `<a href="#/${tab.key}" ${current === tab.key ? 'aria-current="page"' : ''}>${tab.label}</a>`).join('')}</nav>`;
}

function header() {
    return `<header>
        <h1>${state.settings.appName}</h1>
        <p class="sub">${state.team.length ? `فريق السخنة، ${state.team.length} أفراد` : 'فريق السخنة'}</p>
    </header>`;
}

function staleBar() {
    const old = state.lastSync ? Date.now() - state.lastSync > 10 * 60 * 1000 : true;
    if (state.online && !old) return '';
    const when = state.lastSync
        ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).format(new Date(state.lastSync))
        : 'لسه مافيش';
    return `<p class="stale">بتشوف آخر نسخة محفوظة${state.lastSync ? ` — آخر تحديث ${when}` : ''}</p>`;
}

function identityBar() {
    const isMan = Boolean(state.who);
    const name = isMan ? memberName(state.who) : 'مش محدّد';
    return `<div class="who">
        <span>إنت: <b>${name}</b></span>
        <button class="ghost" id="switchwho">${isMan ? 'تغيير' : 'اختار اسمك'}</button>
    </div>
    ${state.note ? `<p class="hint">${state.note}</p>` : ''}
    ${state.push ? `<p class="hint">${state.push}</p>` : ''}`;
}

function viewWho() {
    const picks = sheetOrdered().map(member => `<button class="pick" data-who="${member.id}">${member.name}</button>`).join('');
    return `<section class="section">
        <h2>مين إنت؟</h2>
        <p class="hint">اختار اسمك عشان يتعلّم صفك في الكشف. الاختيار بيتحفظ على الموبايل ده ومش بيغيّر أي حاجة عند حسن.</p>
        <div class="card picks">${picks || '<p class="empty">مفيش أسماء لسه.</p>'}</div>
    </section>`;
}

function render() {
    if (!state.configured) {
        appEl.innerHTML = `<h1>توزيع الورديات</h1><p class="empty">الصفحة لسه مش متوصلة بقاعدة البيانات.</p>`;
        return;
    }
    if (state.error) {
        appEl.innerHTML = `${header()}<p class="empty">مشكلة في القراءة: ${state.error}</p>`;
        wire();
        return;
    }
    if (state.gate === 'checking' || state.gate === 'error') {
        appEl.innerHTML = `${header()}<p class="empty">${state.gateError || 'بنتأكد من المتصفح…'}</p>`;
        return;
    }
    if (state.gate === 'needCode') {
        appEl.innerHTML = `${header()}${codeScreen()}`;
        wire();
        return;
    }
    if (!state.who) {
        appEl.innerHTML = `${header()}${staleBar()}${viewWho()}`;
        wire();
        return;
    }
    const current = route();
    let body = '';
    if (current === 'keshf') body = viewKeshf();
    else if (current === 'dist') body = viewDist();
    else if (current === 'rests') body = viewRests();
    else if (current === 'cranes') body = viewCranes();
    else if (current === 'log') body = viewLog();
    else body = viewToday();
    appEl.innerHTML = `${header()}${staleBar()}${body}${nav()}<p class="foot">قراءة بس · التعديل من تطبيق الأندرويد عند حسن</p>`;
    wire();
}

function dayBar() {
    return `<div class="daybar">
        <button id="prev" aria-label="اليوم اللي قبله">‹</button>
        <span class="date">${prettyDate(state.date)}</span>
        <button id="next" aria-label="اليوم اللي بعده">›</button>
    </div>
    ${state.date !== todayKey() ? '<p class="hint"><button class="ghost" id="today">رجّع للنهاردة</button></p>' : ''}`;
}

function viewToday() {
    const day = dayData();
    const rows = sheetOrdered().map((member, index) => {
        const mark = day && day.men ? day.men[member.id] : undefined;
        const cranes = cranesOf(day, member.id);
        return `<div class="row${member.id === state.who ? ' me' : ''}">
            <span class="no">${index + 1}</span>
            <span class="name">${member.name}</span>
            ${cranes.length ? `<span class="crane">كرين ${cranes.map(craneName).join(' · ')}</span>` : ''}
            <span class="state ${mark || ''}">${mark ? STATE_NAME[mark] : 'مش محدد'}</span>
        </div>`;
    }).join('');
    const title = day && day.title ? day.title : '';
    return `<section class="section">
        ${identityBar()}
        ${dayBar()}
        ${title ? `<p class="pill">${title}</p>` : ''}
        <div class="card rows">${state.team.length ? rows : '<p class="empty">مفيش أسماء لسه.</p>'}</div>
    </section>`;
}

function viewKeshf() {
    const day = dayData();
    const rows = sheetOrdered().map((member, index) => {
        const mark = day && day.men ? day.men[member.id] : undefined;
        return `<div class="krow${member.id === state.who ? ' me' : ''}">
            <span class="no">${index + 1}</span>
            <span class="name">${member.name}</span>
            <span class="state ${mark || ''}">${mark ? STATE_NAME[mark] : 'مش محدد'}</span>
        </div>`;
    }).join('');
    return `<section class="section">
        ${identityBar()}
        ${dayBar()}
        <h2>الكشف</h2>
        <p class="hint">الترتيب زي ما حسن ظبّطه.</p>
        <div class="card krows">${state.team.length ? rows : '<p class="empty">مفيش أسماء لسه.</p>'}</div>
        <p class="hint"><button class="primary" id="share">ابعتها واتساب</button> <button class="ghost" id="copy">انسخ النص</button></p>
    </section>`;
}

function viewDist() {
    const day = dayData();
    const rows = state.cranes.map(crane => {
        const holders = sheetOrdered().filter(member => cranesOf(day, member.id).includes(crane.id));
        return `<div class="row"><span class="name">كرين ${crane.name}</span><span class="crane">${holders.length ? holders.map(item => item.name).join(' · ') : 'فاضي'}</span></div>`;
    }).join('');
    return `<section class="section">
        ${identityBar()}
        ${dayBar()}
        <h2>توزيعة الكرينات</h2>
        <p class="hint">مين ماسك أنهي كرين النهاردة.</p>
        <div class="card rows">${state.cranes.length ? rows : '<p class="empty">مفيش كرينات لسه.</p>'}</div>
    </section>`;
}

function viewRests() {
    // ترتيب الراحات عنده خانته لوحده في التطبيق (restOrder) — مش ترتيب الكشف.
    const rows = [...state.team]
        .sort((a, b) => ((a.restOrder || a.sheet || 0) - (b.restOrder || b.sheet || 0)))
        .map(member => `<div class="row${member.id === state.who ? ' me' : ''}"><span class="name">${member.name}</span><span class="crane">مسك ${member.waitNo ?? 0}</span></div>`)
        .join('');
    return `<section class="section">
        ${identityBar()}
        <h2>راحات الكرينات</h2>
        <p class="hint">عدد المسك لكل واحد، واللي فوق أقل مسك.</p>
        <div class="card rows">${state.team.length ? rows : '<p class="empty">مفيش أسماء لسه.</p>'}</div>
    </section>`;
}

function viewCranes() {
    const rows = state.cranes.map(crane => `<div class="row"><span class="name">كرين ${crane.name}</span><span class="crane">مطلوب ${crane.need ?? 0}</span></div>`).join('');
    return `<section class="section">
        ${identityBar()}
        <h2>الكرينات</h2>
        <div class="card rows">${state.cranes.length ? rows : '<p class="empty">مفيش كرينات لسه.</p>'}</div>
    </section>`;
}

function viewLog() {
    const rows = state.log.map(item => {
        const when = item.at && item.at.seconds ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).format(new Date(item.at.seconds * 1000)) : '';
        return `<div class="row"><span class="name">${item.text || ''}</span><span class="crane">${when}</span></div>`;
    }).join('');
    return `<section class="section">
        ${identityBar()}
        <h2>السجل</h2>
        <p class="hint">آخر التغييرات اللي حسن عملها.</p>
        <div class="card rows">${state.log.length ? rows : '<p class="empty">مفيش تغييرات لسه.</p>'}</div>
    </section>`;
}

function distributionText() {
    const day = dayData();
    const title = day && day.title ? day.title : '';
    const lines = sheetOrdered().map(member => {
        const mark = day && day.men ? day.men[member.id] : undefined;
        const cranes = cranesOf(day, member.id);
        return `${member.name}: ${mark ? STATE_NAME[mark] : 'مش محدد'}${cranes.length ? ` · كرين ${cranes.map(craneName).join(' · ')}` : ''}`;
    });
    return [`توزيع ${prettyDate(state.date)}`, title, ...lines].filter(Boolean).join('\n');
}

async function shareText() {
    const text = distributionText();
    if (navigator.share) {
        try {
            await navigator.share({ text });
            return;
        } catch (error) {
            /* المستخدم قفل المشاركة: نكمّل بالنسخ. */
        }
    }
    await copyText(text);
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        state.note = 'النص اتنسخ. الصقه في واتساب.';
    } catch (error) {
        state.note = 'النسخ مامشيش. علّم على النص وانسخه بإيدك.';
    }
    render();
}

/* ---------------- الإشعارات: تسجيل الجهاز بس، مفيش أي كتابة بيانات ---------------- */

async function setupPush() {
    if (state.pushTried || !state.configured) return;
    state.pushTried = true;
    if (!('serviceWorker' in navigator) || !('Notification' in window)) {
        state.push = 'المتصفح ده مش بيدعم الإشعارات.';
        return;
    }
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (!standalone) {
        state.push = 'ضيفه على الشاشة الرئيسية عشان تقدر تشغّل الإشعارات.';
        return;
    }
    try {
        const registration = await navigator.serviceWorker.register('./firebase-messaging-sw.js');
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission !== 'granted') {
            state.push = 'الإشعارات مقفولة من إعدادات الموبايل.';
            render();
            return;
        }
        const supported = await isSupported().catch(() => false);
        if (!supported) {
            state.push = 'المتصفح ده مش بيدعم إشعارات الويب.';
            render();
            return;
        }
        const token = await getToken(getMessaging(), { vapidKey: VAPID_PUBLIC, serviceWorkerRegistration: registration });
        state.push = token ? 'الإشعارات متسجلة على الموبايل ده.' : 'مقدرتش أجيب توكن الإشعارات.';
        if (token) {
            fetch(SENDER_URL, {
                method: 'POST',
                mode: 'no-cors',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ registerWeb: { token, model: String(navigator.userAgent).slice(0, 60) } }),
            }).catch(() => {});
        }
    } catch (error) {
        state.push = 'تسجيل الإشعارات مامشيش.';
    }
    render();
}

/* ---------------- الأحداث ---------------- */

function wire() {
    const on = (id, event, handler) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(event, handler);
    };
    on('prev', 'click', () => { state.date = shiftDate(state.date, -1); render(); });
    on('next', 'click', () => { state.date = shiftDate(state.date, 1); render(); });
    on('today', 'click', () => { state.date = todayKey(); render(); });
    on('switchwho', 'click', () => setWho(''));
    on('gatego', 'click', () => submitCode());
    const gateInput = document.getElementById('gatecode');
    if (gateInput) gateInput.addEventListener('input', event => { state.code = event.target.value; });
    on('share', 'click', () => shareText());
    on('copy', 'click', () => copyText(distributionText()));
    appEl.querySelectorAll('[data-who]').forEach(button => {
        button.addEventListener('click', () => setWho(button.dataset.who));
    });
}

/* ---------------- البداية ---------------- */

let db = null;

window.addEventListener('hashchange', render);
window.addEventListener('online', () => { state.online = true; render(); });
window.addEventListener('offline', () => { state.online = false; render(); });

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
        setupPush();
    });
}

if (state.configured) {
    const firebase = initializeApp(firebaseConfig);
    db = initializeFirestore(firebase, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
    openGate();
} else {
    render();
}
