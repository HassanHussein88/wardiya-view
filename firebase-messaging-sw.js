/* إشعارات الويب: بتشتغل بس على آيفون 16.4+ بعد التثبيت على الشاشة الرئيسية، وعلى أندرويد كروم. */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

firebase.initializeApp({
    apiKey: 'AIzaSyCb_59-u2s9W7mh_mF9NHiV6QXO-etw5D4',
    authDomain: 'wardiya-hs.firebaseapp.com',
    projectId: 'wardiya-hs',
    storageBucket: 'wardiya-hs.firebasestorage.app',
    messagingSenderId: '147634916240',
    appId: '1:147634916240:web:c125595bced3d65a0d8115',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage(payload => {
    const note = payload.notification || {};
    const data = payload.data || {};
    const title = note.title || 'توزيع الورديات';
    const body = note.body || data.text || '';
    self.registration.showNotification(title, {
        body,
        icon: './icon-192.png',
        badge: './icon-192.png',
        dir: 'rtl',
        lang: 'ar',
        tag: 'wardiya',
    });
});
