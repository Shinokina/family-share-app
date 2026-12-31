/* ==========================================================================
   firebase-messaging-sw.js
   PWAキャッシュ（オフラインシェル）＋ Firebase Cloud Messaging バックグラウンド通知受信
   ========================================================================== */

const CACHE_NAME = 'family-app-cache-v1';
const STATIC_ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

// ==========================================================================
// 【Firebase接続情報】
// app.js と同じ firebaseConfig の中身に書き換えて使用してください
// ==========================================================================
const firebaseConfig = {
    apiKey: "AIzaSyDSfPkD4MpEaPpIHtvF1olDRtZWMjxEh5U",
    authDomain: "family-share-app-4e2ab.firebaseapp.com",
    projectId: "family-share-app-4e2ab",
    storageBucket: "family-share-app-4e2ab.firebasestorage.app",
    messagingSenderId: "655040380567",
    appId: "1:655040380567:web:ad310e57654426eb1cb3d2"
  };


// Firebase Compat SDK（Service Worker 用）
try {
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

  const isConfigured =
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('YOUR_') &&
    firebaseConfig.messagingSenderId &&
    !firebaseConfig.messagingSenderId.startsWith('YOUR_');

  if (isConfigured && typeof firebase !== 'undefined') {
    if (!firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }

    const messaging = firebase.messaging();

    // バックグラウンド通知受信（data-only メッセージ用）
    // ※ notification ペイロード付きメッセージはブラウザ/FCMが自動表示するため重複表示を防止
    messaging.onBackgroundMessage((payload) => {
      if (payload && payload.notification) {
        return;
      }

      const data = (payload && payload.data) || {};
      const title = data.title || 'ふたりの共有ノート';
      const body = data.body || '新しいお知らせがあります';
      const targetUrl = data.url || './';

      self.registration.showNotification(title, {
        body,
        icon: './icon-192.png',
        badge: './icon-192.png',
        data: { url: targetUrl }
      });
    });
  }
} catch (error) {
  console.warn('[SW] Firebase Messaging init skipped:', error);
}

// ==========================================================================
// PWA キャッシュ管理
// ==========================================================================
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .catch((err) => console.warn('[SW] Cache preload warning:', err))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // GET 以外や別オリジン（Firebase API / Google 認証など）はそのまま通過させる
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Firebase Auth 関連パスはキャッシュしない
  if (url.pathname.includes('/__/auth/')) return;

  // Network-First 戦略（GitHub Pages の更新を即座に反映しつつオフラインにも対応）
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('オフラインです', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
      )
  );
});

// ==========================================================================
// 通知タップ時にアプリを開く / フォーカスする
// ==========================================================================
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || './';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});
