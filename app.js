/* ==========================================================================
   ふたりの共有ノート - メインアプリケーション (ES Module / ビルド不要)
   ========================================================================== */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  getDocs,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  getMessaging,
  getToken,
  onMessage,
  isSupported as isMessagingSupported
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js';


// 【Firebase接続情報】
// ※以下の値をご自身のFirebaseプロジェクトの値に書き換えて使用してください
// ※firebase-messaging-sw.js の firebaseConfig も同じ値に書き換えてください
// ==========================================================================
const firebaseConfig = {
  apiKey: "AIzaSyDSfPkD4MpEaPpIHtvF1olDRtZWMjxEh5U",
  authDomain: "family-share-app-4e2ab.firebaseapp.com",
  projectId: "family-share-app-4e2ab",
  storageBucket: "family-share-app-4e2ab.firebasestorage.app",
  messagingSenderId: "655040380567",
  appId: "1:655040380567:web:ad310e57654426eb1cb3d2"
};

// ウェブプッシュ証明書の鍵ペア（VAPIDキー）
const VAPID_KEY = "BHlOpjgTmQJeWCzUyEq08L2ty56MjsDzzx5k2vLJYag3qvBFe5heoce7ByntJOpF9NqaVUuWHwPmM_aVyzNI4xU";

// ==========================================================================
// 定数・マスターデータ
// ==========================================================================
const TAB_TITLES = {
  calendar: 'カレンダー',
  shopping: '買い物リスト',
  supplies: '備品交換'
};

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

const DEFAULT_FREQUENT_ITEMS = [
  '牛乳',
  '卵',
  '食パン',
  '納豆',
  '豆腐',
  '鶏肉',
  '豚肉',
  '玉ねぎ',
  'もやし',
  'バナナ',
  'お米',
  'トイレットペーパー',
  'ティッシュ',
  '食器用洗剤',
  '洗濯洗剤',
  'ゴミ袋',
  '歯磨き粉'
];

const OWNER_CLASS_MAP = {
  '忍': 'owner-me',
  '自分': 'owner-me',
  '健祐': 'owner-husband',
  '夫': 'owner-husband',
  '2人': 'owner-both'
};

function normalizeOwner(owner) {
  if (owner === '自分' || owner === '忍') return '忍';
  if (owner === '夫' || owner === '健祐') return '健祐';
  return '2人';
}

const LS_DEVICE_ID = 'familyApp_deviceId';
const LS_FCM_TOKEN = 'familyApp_fcmToken';
const LS_HOLIDAYS_CACHE = 'familyApp_holidays_v1';
const HOLIDAYS_API_URL = 'https://holidays-jp.github.io/api/v1/date.json';
const HOLIDAYS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7日間キャッシュ

// ==========================================================================
// アプリケーション状態
// ==========================================================================
const now = new Date();
const state = {
  user: null,
  activeTab: 'calendar',
  calYear: now.getFullYear(),
  calMonth: now.getMonth(), // 0-11
  selectedDate: formatYMD(now),
  calView: 'month', // 'month' | 'list'
  holidays: {}, // { 'YYYY-MM-DD': '祝日名' }
  events: [],
  shopping: [],
  frequentShopping: [],
  supplies: [],
  unsubscribers: [],
  swRegistration: null,
  messaging: null,
  toastTimer: null
};

// Firebase インスタンス
let app = null;
let auth = null;
let db = null;

// ==========================================================================
// DOM要素参照
// ==========================================================================
const dom = {
  loadingScreen: document.getElementById('loading-screen'),
  loginScreen: document.getElementById('login-screen'),
  configWarning: document.getElementById('config-warning'),
  btnGoogleLogin: document.getElementById('btn-google-login'),
  loginError: document.getElementById('login-error'),

  appShell: document.getElementById('app-shell'),
  headerTitle: document.getElementById('header-title'),
  headerAvatar: document.getElementById('header-avatar'),
  btnOpenSettings: document.getElementById('btn-open-settings'),
  fabAdd: document.getElementById('fab-add'),

  navTabs: document.querySelectorAll('.nav-tab'),
  tabPanels: {
    calendar: document.getElementById('tab-calendar'),
    shopping: document.getElementById('tab-shopping'),
    supplies: document.getElementById('tab-supplies')
  },
  navBadgeShopping: document.getElementById('nav-badge-shopping'),
  navBadgeSupplies: document.getElementById('nav-badge-supplies'),

  // カレンダー
  btnPrevMonth: document.getElementById('btn-prev-month'),
  btnNextMonth: document.getElementById('btn-next-month'),
  btnToday: document.getElementById('btn-today'),
  calendarMonthLabel: document.getElementById('calendar-month-label'),
  calViewButtons: document.querySelectorAll('[data-cal-view]'),
  calendarMonthView: document.getElementById('calendar-month-view'),
  calendarListView: document.getElementById('calendar-list-view'),
  calendarGrid: document.getElementById('calendar-grid'),
  selectedDateLabel: document.getElementById('selected-date-label'),
  btnAddEventInline: document.getElementById('btn-add-event-inline'),
  selectedDayEvents: document.getElementById('selected-day-events'),

  // 買い物リスト
  shoppingAddForm: document.getElementById('shopping-add-form'),
  shoppingInput: document.getElementById('shopping-input'),
  btnEditFrequent: document.getElementById('btn-edit-frequent'),
  quickBuyChips: document.getElementById('quick-buy-chips'),
  shoppingActiveList: document.getElementById('shopping-active-list'),
  shoppingCheckedSection: document.getElementById('shopping-checked-section'),
  shoppingCheckedTitle: document.getElementById('shopping-checked-title'),
  btnClearChecked: document.getElementById('btn-clear-checked'),
  shoppingCheckedList: document.getElementById('shopping-checked-list'),

  // モーダル：よく買うもの編集
  modalFrequent: document.getElementById('modal-frequent'),
  frequentAddForm: document.getElementById('frequent-add-form'),
  frequentAddInput: document.getElementById('frequent-add-input'),
  frequentSeedBox: document.getElementById('frequent-seed-box'),
  btnSeedFrequent: document.getElementById('btn-seed-frequent'),
  frequentEditList: document.getElementById('frequent-edit-list'),

  // 備品交換
  suppliesSummary: document.getElementById('supplies-summary'),
  suppliesList: document.getElementById('supplies-list'),

  // モーダル：予定
  modalEvent: document.getElementById('modal-event'),
  modalEventTitle: document.getElementById('modal-event-title'),
  eventForm: document.getElementById('event-form'),
  eventId: document.getElementById('event-id'),
  eventTitle: document.getElementById('event-title'),
  eventDate: document.getElementById('event-date'),
  eventTime: document.getElementById('event-time'),
  eventMemo: document.getElementById('event-memo'),
  btnDeleteEvent: document.getElementById('btn-delete-event'),

  // モーダル：備品
  modalSupply: document.getElementById('modal-supply'),
  modalSupplyTitle: document.getElementById('modal-supply-title'),
  supplyForm: document.getElementById('supply-form'),
  supplyId: document.getElementById('supply-id'),
  supplyName: document.getElementById('supply-name'),
  supplyLastDate: document.getElementById('supply-last-date'),
  supplyIntervalValue: document.getElementById('supply-interval-value'),
  supplyIntervalUnit: document.getElementById('supply-interval-unit'),
  supplyNextPreview: document.getElementById('supply-next-preview'),
  supplyNotifyDays: document.getElementById('supply-notify-days'),
  btnDeleteSupply: document.getElementById('btn-delete-supply'),

  // モーダル：設定
  modalSettings: document.getElementById('modal-settings'),
  settingsAvatar: document.getElementById('settings-avatar'),
  settingsName: document.getElementById('settings-name'),
  settingsEmail: document.getElementById('settings-email'),
  notifStatusBadge: document.getElementById('notif-status-badge'),
  notifHelpText: document.getElementById('notif-help-text'),
  btnEnableNotifications: document.getElementById('btn-enable-notifications'),
  btnLogout: document.getElementById('btn-logout'),

  toast: document.getElementById('toast')
};

// ==========================================================================
// 日付ユーティリティ（ローカルタイムゾーン基準・YYYY-MM-DD統一）
// ==========================================================================
function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatYMD(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function getTodayYMD() {
  return formatYMD(new Date());
}

function parseYMD(ymd) {
  if (!ymd || typeof ymd !== 'string') return null;
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function diffDays(fromYMD, toYMD) {
  const d1 = parseYMD(fromYMD);
  const d2 = parseYMD(toYMD);
  if (!d1 || !d2) return 0;
  const utc1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate());
  const utc2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate());
  return Math.round((utc2 - utc1) / 86400000);
}

function calculateNextReplaceDate(lastReplacedDate, intervalValue, intervalUnit) {
  const base = parseYMD(lastReplacedDate);
  const val = parseInt(intervalValue, 10);
  if (!base || !Number.isFinite(val) || val < 1) return '';

  const year = base.getFullYear();
  const month = base.getMonth();
  const day = base.getDate();

  let target;
  switch (intervalUnit) {
    case '日':
    case 'day':
    case 'days':
      target = new Date(year, month, day + val);
      break;
    case '週間':
    case 'week':
    case 'weeks':
      target = new Date(year, month, day + val * 7);
      break;
    case 'か月':
    case 'month':
    case 'months': {
      // 月末日のズレを防止（例：1/31 + 1か月 → 2/28）
      const lastDayOfTargetMonth = new Date(year, month + val + 1, 0).getDate();
      target = new Date(year, month + val, Math.min(day, lastDayOfTargetMonth));
      break;
    }
    case '年':
    case 'year':
    case 'years': {
      const lastDayOfTargetMonth = new Date(year + val, month + 1, 0).getDate();
      target = new Date(year + val, month, Math.min(day, lastDayOfTargetMonth));
      break;
    }
    default:
      target = new Date(year, month + val, day);
  }

  return formatYMD(target);
}

function formatJapaneseMD(ymd) {
  const d = parseYMD(ymd);
  if (!d) return ymd;
  return `${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAYS_JA[d.getDay()]}）`;
}

function formatJapaneseYMD(ymd) {
  const d = parseYMD(ymd);
  if (!d) return '—';
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}（${WEEKDAYS_JA[d.getDay()]}）`;
}

function normalizeIntervalUnit(unit) {
  const map = {
    day: '日',
    days: '日',
    week: '週間',
    weeks: '週間',
    month: 'か月',
    months: 'か月',
    year: '年',
    years: '年'
  };
  return map[unit] || unit || 'か月';
}

// ==========================================================================
// 共通UIヘルパー
// ==========================================================================
function showToast(message, duration = 2600) {
  dom.toast.textContent = message;
  dom.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    dom.toast.hidden = true;
  }, duration);
}

function openModal(modalEl) {
  modalEl.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeModal(modalEl) {
  modalEl.hidden = true;
  const anyOpen = [
    dom.modalEvent,
    dom.modalFrequent,
    dom.modalSupply,
    dom.modalSettings
  ].some((m) => !m.hidden);
  if (!anyOpen) {
    document.body.style.overflow = '';
  }
}

function getDeviceId() {
  let id = localStorage.getItem(LS_DEVICE_ID);
  if (!id) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      id = window.crypto.randomUUID();
    } else {
      id = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    localStorage.setItem(LS_DEVICE_ID, id);
  }
  return id;
}

function isIOS() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandaloneMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isFirebaseConfigured() {
  return Boolean(
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('YOUR_') &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith('YOUR_')
  );
}

function isVapidConfigured() {
  return Boolean(VAPID_KEY && !VAPID_KEY.startsWith('YOUR_'));
}

// ==========================================================================
// Service Worker 登録（PWA ＋ FCM兼用）
// ==========================================================================
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  if (state.swRegistration) return state.swRegistration;

  try {
    const reg = await navigator.serviceWorker.register('./firebase-messaging-sw.js', {
      scope: './'
    });
    state.swRegistration = reg;
    return reg;
  } catch (err) {
    console.warn('Service Worker 登録に失敗しました:', err);
    return null;
  }
}

// ==========================================================================
// Firebase 初期化・認証
// ==========================================================================
async function initApp() {
  bindEvents();
  renderQuickBuyChips();
  registerServiceWorker();
  loadHolidays();

  if (!isFirebaseConfigured()) {
    dom.loadingScreen.hidden = true;
    dom.loginScreen.hidden = false;
    dom.configWarning.hidden = false;
    dom.btnGoogleLogin.disabled = true;
    return;
  }

  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);

    // リダイレクト認証の結果を受け取る（フォールバック利用時）
    getRedirectResult(auth).catch((err) => {
      console.error('Redirect login error:', err);
      showLoginError('ログインに失敗しました。もう一度お試しください。');
    });

    // フォアグラウンド通知のリスナー準備
    initForegroundMessaging();

    onAuthStateChanged(auth, (user) => {
      dom.loadingScreen.hidden = true;

      if (user) {
        onUserSignedIn(user);
      } else {
        onUserSignedOut();
      }
    });
  } catch (err) {
    console.error('Firebase 初期化エラー:', err);
    dom.loadingScreen.hidden = true;
    dom.loginScreen.hidden = false;
    showLoginError('Firebaseの初期化に失敗しました。接続設定を確認してください。');
  }
}

function showLoginError(message) {
  dom.loginError.textContent = message;
  dom.loginError.hidden = false;
}

async function handleGoogleLogin() {
  if (!auth) return;
  dom.loginError.hidden = true;
  dom.btnGoogleLogin.disabled = true;

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    if (
      err.code === 'auth/popup-blocked' ||
      err.code === 'auth/operation-not-supported-in-this-environment'
    ) {
      try {
        await signInWithRedirect(auth, provider);
        return;
      } catch (redirectErr) {
        console.error(redirectErr);
        showLoginError('ログインに失敗しました。時間をおいて再度お試しください。');
      }
    } else if (err.code === 'auth/popup-closed-by-user') {
      // ユーザーがポップアップを閉じた場合はエラー表示しない
    } else if (err.code === 'auth/unauthorized-domain') {
      showLoginError(
        'このドメインはFirebase認証の承認済みドメインに追加されていません。Firebaseコンソールを確認してください。'
      );
    } else {
      console.error(err);
      showLoginError(`ログインエラー: ${err.message || err.code}`);
    }
  } finally {
    dom.btnGoogleLogin.disabled = false;
  }
}

function onUserSignedIn(user) {
  state.user = user;
  dom.loginScreen.hidden = true;
  dom.appShell.hidden = false;

  // プロフィール反映
  dom.settingsName.textContent = user.displayName || 'ログイン済みユーザー';
  dom.settingsEmail.textContent = user.email || '';

  if (user.photoURL) {
    dom.headerAvatar.src = user.photoURL;
    dom.headerAvatar.alt = user.displayName || '';
    dom.headerAvatar.hidden = false;
    dom.settingsAvatar.src = user.photoURL;
    dom.settingsAvatar.alt = user.displayName || '';
    dom.settingsAvatar.hidden = false;
  } else {
    dom.headerAvatar.hidden = true;
    dom.settingsAvatar.hidden = true;
  }

  subscribeFirestore();
  renderAll();
  refreshNotificationStatus();

  // 既に通知許可済みなら裏でトークンを最新化しておく
  if ('Notification' in window && Notification.permission === 'granted' && isVapidConfigured()) {
    syncFcmToken({ silent: true });
  }
}

function onUserSignedOut() {
  unsubscribeFirestore();
  state.user = null;
  state.events = [];
  state.shopping = [];
  state.frequentShopping = [];
  state.supplies = [];

  closeModal(dom.modalEvent);
  closeModal(dom.modalFrequent);
  closeModal(dom.modalSupply);
  closeModal(dom.modalSettings);

  dom.appShell.hidden = true;
  dom.loginScreen.hidden = false;
}

async function handleLogout() {
  if (!auth) return;
  if (!window.confirm('ログアウトしますか？')) return;
  try {
    await signOut(auth);
    showToast('ログアウトしました');
  } catch (err) {
    console.error(err);
    showToast('ログアウトに失敗しました');
  }
}

// ==========================================================================
// Firestore リアルタイム同期 (onSnapshot)
// ==========================================================================
function unsubscribeFirestore() {
  state.unsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch (_) {
      // ignore
    }
  });
  state.unsubscribers = [];
}

function handleSnapshotError(collectionName, err) {
  console.error(`Firestore [${collectionName}] 同期エラー:`, err);
  if (err.code === 'permission-denied') {
    showToast('データの閲覧権限がありません。ログインアカウントを確認してください。', 4000);
  }
}

function subscribeFirestore() {
  unsubscribeFirestore();
  if (!db) return;

  // 1. events コレクション
  const unsubEvents = onSnapshot(
    collection(db, 'events'),
    (snapshot) => {
      state.events = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data()
      }));
      renderCalendar();
    },
    (err) => handleSnapshotError('events', err)
  );

  // 2. shopping コレクション
  const unsubShopping = onSnapshot(
    collection(db, 'shopping'),
    (snapshot) => {
      state.shopping = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data()
      }));
      renderShopping();
    },
    (err) => handleSnapshotError('shopping', err)
  );

  // 2b. frequentShopping コレクション（よく買うもの）
  const unsubFrequent = onSnapshot(
    collection(db, 'frequentShopping'),
    (snapshot) => {
      state.frequentShopping = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data()
      }));
      renderQuickBuyChips();
      if (!dom.modalFrequent.hidden) {
        renderFrequentEditList();
      }
    },
    (err) => handleSnapshotError('frequentShopping', err)
  );

  // 3. supplies コレクション
  const unsubSupplies = onSnapshot(
    collection(db, 'supplies'),
    (snapshot) => {
      state.supplies = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data()
      }));
      renderSupplies();
    },
    (err) => handleSnapshotError('supplies', err)
  );

  state.unsubscribers = [unsubEvents, unsubShopping, unsubFrequent, unsubSupplies];
}

// ==========================================================================
// タブ切り替え
// ==========================================================================
function switchTab(tabName) {
  if (!dom.tabPanels[tabName]) return;
  state.activeTab = tabName;
  dom.headerTitle.textContent = TAB_TITLES[tabName];

  dom.navTabs.forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  Object.entries(dom.tabPanels).forEach(([name, panel]) => {
    const active = name === tabName;
    panel.hidden = !active;
    panel.classList.toggle('active', active);
  });

  // 買い物リストタブは上部に入力フォームがあるためFABを非表示にする
  dom.fabAdd.hidden = tabName === 'shopping';
  dom.fabAdd.setAttribute(
    'aria-label',
    tabName === 'calendar' ? '予定を追加' : '備品を追加'
  );
}

function renderAll() {
  renderCalendar();
  renderQuickBuyChips();
  renderShopping();
  renderSupplies();
}

// ==========================================================================
// 1. カレンダー機能
// ==========================================================================
async function loadHolidays() {
  let cached = null;
  try {
    const raw = localStorage.getItem(LS_HOLIDAYS_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.data && typeof parsed.data === 'object') {
        cached = parsed;
        state.holidays = parsed.data;
      }
    }
  } catch (err) {
    console.warn('祝日キャッシュの読み込みをスキップ:', err);
  }

  const isFresh =
    cached &&
    typeof cached.fetchedAt === 'number' &&
    Date.now() - cached.fetchedAt < HOLIDAYS_CACHE_TTL_MS;

  if (isFresh) return;

  try {
    const res = await fetch(HOLIDAYS_API_URL, { cache: 'default' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      state.holidays = data;
      try {
        localStorage.setItem(
          LS_HOLIDAYS_CACHE,
          JSON.stringify({ fetchedAt: Date.now(), data })
        );
      } catch (_) {
        // ストレージ容量制限などは無視
      }
      if (state.user) {
        renderCalendar();
      }
    }
  } catch (err) {
    console.warn('祝日データの取得に失敗しました（通常表示を継続します）:', err);
  }
}

function getHolidayName(ymd) {
  return (state.holidays && state.holidays[ymd]) || '';
}

function getEventsByDateMap() {
  const map = new Map();
  for (const ev of state.events) {
    if (!ev.date) continue;
    if (!map.has(ev.date)) map.set(ev.date, []);
    map.get(ev.date).push(ev);
  }
  for (const list of map.values()) {
    list.sort(compareEvents);
  }
  return map;
}

function compareEvents(a, b) {
  const tA = a.time || '';
  const tB = b.time || '';
  if (!tA && tB) return -1;
  if (tA && !tB) return 1;
  if (tA !== tB) return tA.localeCompare(tB);
  return (a.title || '').localeCompare(b.title || '', 'ja');
}

function renderCalendar() {
  dom.calendarMonthLabel.textContent = `${state.calYear}年${state.calMonth + 1}月`;

  const isMonthView = state.calView === 'month';
  dom.calendarMonthView.hidden = !isMonthView;
  dom.calendarListView.hidden = isMonthView;

  const eventsMap = getEventsByDateMap();
  if (isMonthView) {
    renderCalendarGrid(eventsMap);
    renderSelectedDayEvents(eventsMap);
  } else {
    renderCalendarListView(eventsMap);
  }
}

function renderCalendarGrid(eventsMap) {
  const todayYMD = getTodayYMD();
  const firstDay = new Date(state.calYear, state.calMonth, 1);
  const startDow = firstDay.getDay(); // 0=日
  const daysInMonth = new Date(state.calYear, state.calMonth + 1, 0).getDate();
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

  const frag = document.createDocumentFragment();

  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(state.calYear, state.calMonth, 1 - startDow + i);
    const ymd = formatYMD(cellDate);
    const isOutside = cellDate.getMonth() !== state.calMonth;
    const dow = cellDate.getDay();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cal-cell';
    btn.dataset.date = ymd;
    const holidayName = getHolidayName(ymd);
    btn.setAttribute(
      'aria-label',
      holidayName ? `${formatJapaneseYMD(ymd)} ${holidayName}` : formatJapaneseYMD(ymd)
    );

    if (isOutside) btn.classList.add('is-outside');
    if (dow === 0) btn.classList.add('is-sun');
    if (dow === 6) btn.classList.add('is-sat');
    if (holidayName) btn.classList.add('is-holiday');
    if (ymd === todayYMD) btn.classList.add('is-today');
    if (ymd === state.selectedDate) btn.classList.add('is-selected');

    const numSpan = document.createElement('span');
    numSpan.className = 'cal-day-num';
    numSpan.textContent = String(cellDate.getDate());
    btn.appendChild(numSpan);

    if (holidayName) {
      const holidayEl = document.createElement('span');
      holidayEl.className = 'cal-holiday-name';
      holidayEl.textContent = holidayName;
      btn.appendChild(holidayEl);
    }

    const eventsWrap = document.createElement('span');
    eventsWrap.className = 'cal-events';

    const dayEvents = eventsMap.get(ymd) || [];
    if (dayEvents.length > 0) {
      const MAX_VISIBLE = 2;
      const visibleEvents = dayEvents.slice(0, MAX_VISIBLE);

      visibleEvents.forEach((ev) => {
        const owner = normalizeOwner(ev.owner);
        const ownerClass = OWNER_CLASS_MAP[owner] || 'owner-both';
        const pill = document.createElement('span');
        pill.className = `cal-event-label ${ownerClass}`;
        pill.textContent = ev.title || '(無題)';
        eventsWrap.appendChild(pill);
      });

      if (dayEvents.length > MAX_VISIBLE) {
        const more = document.createElement('span');
        more.className = 'cal-event-more';
        more.textContent = `+他${dayEvents.length - MAX_VISIBLE}件`;
        eventsWrap.appendChild(more);
      }
    }

    btn.appendChild(eventsWrap);
    frag.appendChild(btn);
  }

  dom.calendarGrid.replaceChildren(frag);
}

function createEventCard(ev) {
  const owner = normalizeOwner(ev.owner);
  const ownerClass = OWNER_CLASS_MAP[owner] || 'owner-both';

  const card = document.createElement('button');
  card.type = 'button';
  card.className = `event-card ${ownerClass}`;
  card.addEventListener('click', () => openEventModal(ev));

  const top = document.createElement('div');
  top.className = 'event-card-top';

  const timeEl = document.createElement('span');
  timeEl.className = 'event-time';
  timeEl.textContent = ev.time ? ev.time : '終日';

  const badge = document.createElement('span');
  badge.className = `owner-badge ${ownerClass}`;
  badge.textContent = owner;

  top.append(timeEl, badge);

  const titleEl = document.createElement('p');
  titleEl.className = 'event-title';
  titleEl.textContent = ev.title || '(無題)';

  card.append(top, titleEl);

  if (ev.memo) {
    const memoEl = document.createElement('p');
    memoEl.className = 'event-memo';
    memoEl.textContent = ev.memo;
    card.appendChild(memoEl);
  }

  return card;
}

function renderSelectedDayEvents(eventsMap) {
  const todayYMD = getTodayYMD();
  const label = formatJapaneseMD(state.selectedDate);
  const holidayName = getHolidayName(state.selectedDate);
  const titleText =
    state.selectedDate === todayYMD ? `${label}（今日）の予定` : `${label}の予定`;

  dom.selectedDateLabel.replaceChildren(document.createTextNode(titleText));
  if (holidayName) {
    const badge = document.createElement('span');
    badge.className = 'holiday-badge';
    badge.textContent = holidayName;
    dom.selectedDateLabel.appendChild(badge);
  }

  const dayEvents = eventsMap.get(state.selectedDate) || [];
  if (dayEvents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'この日の予定はありません';
    dom.selectedDayEvents.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  dayEvents.forEach((ev) => frag.appendChild(createEventCard(ev)));
  dom.selectedDayEvents.replaceChildren(frag);
}

function renderCalendarListView(eventsMap) {
  const prefix = `${state.calYear}-${pad2(state.calMonth + 1)}-`;
  const todayYMD = getTodayYMD();
  const dates = Array.from(eventsMap.keys())
    .filter((d) => d.startsWith(prefix))
    .sort();

  if (dates.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = `${state.calYear}年${state.calMonth + 1}月の予定はありません`;
    dom.calendarListView.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  dates.forEach((ymd) => {
    const group = document.createElement('div');
    group.className = 'list-date-group';

    const heading = document.createElement('div');
    heading.className = 'list-date-heading';
    heading.textContent = formatJapaneseMD(ymd);

    if (ymd === todayYMD) {
      const tag = document.createElement('span');
      tag.className = 'today-tag';
      tag.textContent = '今日';
      heading.appendChild(tag);
    }

    const holidayName = getHolidayName(ymd);
    if (holidayName) {
      const badge = document.createElement('span');
      badge.className = 'holiday-badge';
      badge.textContent = holidayName;
      heading.appendChild(badge);
    }

    group.appendChild(heading);

    const list = eventsMap.get(ymd) || [];
    list.forEach((ev) => group.appendChild(createEventCard(ev)));
    frag.appendChild(group);
  });

  dom.calendarListView.replaceChildren(frag);
}

function openEventModal(ev = null) {
  if (ev) {
    dom.modalEventTitle.textContent = '予定を編集';
    dom.eventId.value = ev.id;
    dom.eventTitle.value = ev.title || '';
    dom.eventDate.value = ev.date || state.selectedDate;
    dom.eventTime.value = ev.time || '';
    dom.eventMemo.value = ev.memo || '';
    const ownerVal = normalizeOwner(ev.owner);
    const radio = dom.eventForm.querySelector(
      `input[name="event-owner"][value="${ownerVal}"]`
    );
    if (radio) radio.checked = true;
    dom.btnDeleteEvent.hidden = false;
  } else {
    dom.modalEventTitle.textContent = '予定を追加';
    dom.eventId.value = '';
    dom.eventTitle.value = '';
    dom.eventDate.value = state.selectedDate || getTodayYMD();
    dom.eventTime.value = '';
    dom.eventMemo.value = '';
    const defaultRadio = dom.eventForm.querySelector(
      'input[name="event-owner"][value="2人"]'
    );
    if (defaultRadio) defaultRadio.checked = true;
    dom.btnDeleteEvent.hidden = true;
  }

  openModal(dom.modalEvent);
}

async function handleSaveEvent(e) {
  e.preventDefault();
  if (!db) return;

  const title = dom.eventTitle.value.trim();
  const date = dom.eventDate.value;
  const time = dom.eventTime.value || '';
  const checkedOwner = dom.eventForm.querySelector('input[name="event-owner"]:checked');
  const owner = checkedOwner ? checkedOwner.value : '2人';
  const memo = dom.eventMemo.value.trim();
  const id = dom.eventId.value;

  if (!title || !date) {
    showToast('タイトルと日付を入力してください');
    return;
  }

  const payload = {
    title,
    date,
    time,
    owner,
    memo,
    updatedAt: serverTimestamp()
  };

  try {
    if (id) {
      await updateDoc(doc(db, 'events', id), payload);
      showToast('予定を更新しました');
    } else {
      await addDoc(collection(db, 'events'), payload);
      showToast('予定を追加しました');
    }

    // 追加・編集した日付を選択状態にする
    const parsed = parseYMD(date);
    if (parsed) {
      state.selectedDate = date;
      state.calYear = parsed.getFullYear();
      state.calMonth = parsed.getMonth();
    }
    closeModal(dom.modalEvent);
  } catch (err) {
    console.error('予定保存エラー:', err);
    showToast('予定の保存に失敗しました');
  }
}

async function handleDeleteEvent() {
  const id = dom.eventId.value;
  if (!db || !id) return;
  if (!window.confirm('この予定を削除しますか？')) return;

  try {
    await deleteDoc(doc(db, 'events', id));
    closeModal(dom.modalEvent);
    showToast('予定を削除しました');
  } catch (err) {
    console.error('予定削除エラー:', err);
    showToast('予定の削除に失敗しました');
  }
}

// ==========================================================================
// 2. 買い物リスト機能
// ==========================================================================
function getSortedFrequentItems() {
  return [...state.frequentShopping].sort((a, b) =>
    (a.name || '').localeCompare(b.name || '', 'ja')
  );
}

function renderQuickBuyChips() {
  const items =
    state.frequentShopping.length > 0
      ? getSortedFrequentItems().map((item) => item.name).filter(Boolean)
      : DEFAULT_FREQUENT_ITEMS;

  const frag = document.createDocumentFragment();
  items.forEach((name) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-chip';

    const plus = document.createElement('span');
    plus.className = 'quick-chip-plus';
    plus.textContent = '＋';

    const label = document.createElement('span');
    label.textContent = name;

    btn.append(plus, label);
    btn.addEventListener('click', () => addShoppingItem(name, true));
    frag.appendChild(btn);
  });
  dom.quickBuyChips.replaceChildren(frag);
}

function openFrequentModal() {
  dom.frequentAddInput.value = '';
  renderFrequentEditList();
  openModal(dom.modalFrequent);
}

function renderFrequentEditList() {
  const items = getSortedFrequentItems();
  dom.frequentSeedBox.hidden = items.length > 0;

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '登録された定番アイテムはまだありません';
    dom.frequentEditList.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  items.forEach((item) => {
    const form = document.createElement('form');
    form.className = 'frequent-edit-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'text-input frequent-row-input';
    input.value = item.name || '';
    input.maxLength = 60;
    input.required = true;
    input.setAttribute('aria-label', `${item.name || '定番アイテム'}の名前`);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn-frequent-save';
    saveBtn.textContent = '保存';
    saveBtn.disabled = true;

    input.addEventListener('input', () => {
      const trimmed = input.value.trim();
      saveBtn.disabled = !trimmed || trimmed === (item.name || '');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newName = input.value.trim();
      if (!newName || newName === item.name) return;
      await handleRenameFrequentItem(item, newName);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'item-delete-btn';
    delBtn.setAttribute('aria-label', `${item.name}を削除`);
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', () => handleDeleteFrequentItem(item));

    form.append(input, saveBtn, delBtn);
    frag.appendChild(form);
  });

  dom.frequentEditList.replaceChildren(frag);
}

async function handleAddFrequentItem(e) {
  e.preventDefault();
  if (!db) return;
  const name = dom.frequentAddInput.value.trim();
  if (!name) return;

  const exists = state.frequentShopping.some((i) => i.name === name);
  if (exists) {
    showToast(`「${name}」はすでに登録されています`);
    return;
  }

  dom.frequentAddInput.value = '';
  try {
    await addDoc(collection(db, 'frequentShopping'), {
      name,
      updatedAt: serverTimestamp()
    });
    showToast(`「${name}」を定番に追加しました`);
  } catch (err) {
    console.error('定番アイテム追加エラー:', err);
    showToast('追加に失敗しました');
  }
}

async function handleSeedFrequentItems() {
  if (!db || state.frequentShopping.length > 0) return;

  try {
    const batch = writeBatch(db);
    DEFAULT_FREQUENT_ITEMS.forEach((name) => {
      const ref = doc(collection(db, 'frequentShopping'));
      batch.set(ref, {
        name,
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
    showToast('初期の定番候補を保存しました');
  } catch (err) {
    console.error('定番候補の初期登録エラー:', err);
    showToast('保存に失敗しました');
  }
}

async function handleRenameFrequentItem(item, newName) {
  if (!db) return;
  const duplicate = state.frequentShopping.some(
    (i) => i.id !== item.id && i.name === newName
  );
  if (duplicate) {
    showToast(`「${newName}」はすでに登録されています`);
    return;
  }

  try {
    await updateDoc(doc(db, 'frequentShopping', item.id), {
      name: newName,
      updatedAt: serverTimestamp()
    });
    showToast(`「${newName}」に変更しました`);
  } catch (err) {
    console.error('定番アイテム変更エラー:', err);
    showToast('変更に失敗しました');
  }
}

async function handleDeleteFrequentItem(item) {
  if (!db) return;
  try {
    await deleteDoc(doc(db, 'frequentShopping', item.id));
    showToast(`「${item.name}」を削除しました`);
  } catch (err) {
    console.error('定番アイテム削除エラー:', err);
    showToast('削除に失敗しました');
  }
}

async function addShoppingItem(rawName, warnDuplicate = false) {
  if (!db) return;
  const name = rawName.trim();
  if (!name) return;

  if (warnDuplicate) {
    const existsUnchecked = state.shopping.some(
      (item) => !item.checked && item.name === name
    );
    if (existsUnchecked) {
      showToast(`「${name}」はすでにリストに入っています`);
      return;
    }
  }

  try {
    await addDoc(collection(db, 'shopping'), {
      name,
      checked: false,
      updatedAt: serverTimestamp()
    });
    showToast(`「${name}」を追加しました`);
  } catch (err) {
    console.error('買い物アイテム追加エラー:', err);
    showToast('追加に失敗しました');
  }
}

function getTimestampMillis(ts) {
  if (!ts) return Date.now();
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

function renderShopping() {
  const activeItems = state.shopping
    .filter((i) => !i.checked)
    .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));

  const checkedItems = state.shopping
    .filter((i) => i.checked)
    .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));

  // 下部ナビのバッジ更新
  if (activeItems.length > 0) {
    dom.navBadgeShopping.textContent =
      activeItems.length > 99 ? '99+' : String(activeItems.length);
    dom.navBadgeShopping.hidden = false;
  } else {
    dom.navBadgeShopping.hidden = true;
  }

  // 未購入アイテム描画（シンプルな1リスト）
  if (activeItems.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '買うものはありません';
    dom.shoppingActiveList.replaceChildren(empty);
  } else {
    const frag = document.createDocumentFragment();
    activeItems.forEach((item) => frag.appendChild(createShoppingRow(item)));
    dom.shoppingActiveList.replaceChildren(frag);
  }

  // 購入済みアイテム描画
  if (checkedItems.length === 0) {
    dom.shoppingCheckedSection.hidden = true;
    dom.shoppingCheckedList.replaceChildren();
  } else {
    dom.shoppingCheckedSection.hidden = false;
    dom.shoppingCheckedTitle.textContent = `購入済み（${checkedItems.length}件）`;
    const frag = document.createDocumentFragment();
    checkedItems.forEach((item) => frag.appendChild(createShoppingRow(item)));
    dom.shoppingCheckedList.replaceChildren(frag);
  }
}

function createShoppingRow(item) {
  const row = document.createElement('div');
  row.className = `shopping-item${item.checked ? ' is-checked' : ''}`;

  const checkBtn = document.createElement('button');
  checkBtn.type = 'button';
  checkBtn.className = 'check-btn';
  checkBtn.setAttribute('aria-pressed', String(Boolean(item.checked)));
  checkBtn.addEventListener('click', () => toggleShoppingItem(item));

  const box = document.createElement('span');
  box.className = 'checkbox-visual';
  box.textContent = item.checked ? '✓' : '';

  const nameEl = document.createElement('span');
  nameEl.className = 'shopping-item-name';
  nameEl.textContent = item.name || '';

  checkBtn.append(box, nameEl);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'item-delete-btn';
  delBtn.setAttribute('aria-label', `${item.name}を削除`);
  delBtn.textContent = '✕';
  delBtn.addEventListener('click', () => deleteShoppingItem(item));

  row.append(checkBtn, delBtn);
  return row;
}

async function toggleShoppingItem(item) {
  if (!db) return;
  try {
    await updateDoc(doc(db, 'shopping', item.id), {
      checked: !item.checked,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    console.error('チェック更新エラー:', err);
    showToast('更新に失敗しました');
  }
}

async function deleteShoppingItem(item) {
  if (!db) return;
  try {
    await deleteDoc(doc(db, 'shopping', item.id));
  } catch (err) {
    console.error('削除エラー:', err);
    showToast('削除に失敗しました');
  }
}

async function handleClearCheckedShopping() {
  if (!db) return;
  const targets = state.shopping.filter((i) => i.checked);
  if (targets.length === 0) return;

  if (!window.confirm(`購入済みの ${targets.length} 件をまとめて削除しますか？`)) {
    return;
  }

  try {
    const batch = writeBatch(db);
    targets.forEach((item) => batch.delete(doc(db, 'shopping', item.id)));
    await batch.commit();
    showToast(`${targets.length} 件を削除しました`);
  } catch (err) {
    console.error('まとめ削除エラー:', err);
    showToast('削除に失敗しました');
  }
}

// ==========================================================================
// 3. 備品交換機能
// ==========================================================================
function enrichSupply(item) {
  const unit = normalizeIntervalUnit(item.intervalUnit);
  const val = Number(item.intervalValue) || 1;
  const nextDate =
    item.nextReplaceDate && parseYMD(item.nextReplaceDate)
      ? item.nextReplaceDate
      : calculateNextReplaceDate(item.lastReplacedDate, val, unit);
  const today = getTodayYMD();
  const daysRemaining = nextDate ? diffDays(today, nextDate) : 9999;

  return {
    ...item,
    intervalValue: val,
    intervalUnit: unit,
    nextReplaceDate: nextDate,
    notifyDaysBefore:
      item.notifyDaysBefore !== undefined && item.notifyDaysBefore !== null
        ? Number(item.notifyDaysBefore)
        : 3,
    daysRemaining
  };
}

function renderSupplies() {
  const enriched = state.supplies
    .map(enrichSupply)
    .sort((a, b) => {
      if (a.daysRemaining !== b.daysRemaining) {
        return a.daysRemaining - b.daysRemaining;
      }
      return (a.name || '').localeCompare(b.name || '', 'ja');
    });

  const overdueCount = enriched.filter((i) => i.daysRemaining < 0).length;
  const soonCount = enriched.filter(
    (i) => i.daysRemaining >= 0 && i.daysRemaining <= 3
  ).length;
  const urgentTotal = overdueCount + soonCount;

  // 下部ナビのアラートバッジ
  if (urgentTotal > 0) {
    dom.navBadgeSupplies.textContent = String(urgentTotal);
    dom.navBadgeSupplies.hidden = false;
  } else {
    dom.navBadgeSupplies.hidden = true;
  }

  // 上部の注意サマリー
  if (urgentTotal > 0) {
    const parts = [];
    if (overdueCount > 0) parts.push(`期限切れ ${overdueCount}件`);
    if (soonCount > 0) parts.push(`3日以内に交換 ${soonCount}件`);
    dom.suppliesSummary.textContent = `⚠ ${parts.join(' ／ ')}`;
    dom.suppliesSummary.className = `supplies-summary ${overdueCount > 0 ? 'is-danger' : 'is-warn'
      }`;
    dom.suppliesSummary.hidden = false;
  } else {
    dom.suppliesSummary.hidden = true;
  }

  if (enriched.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '登録された備品がありません。右下の「＋」から追加できます。';
    dom.suppliesList.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  enriched.forEach((item) => {
    const isOverdue = item.daysRemaining < 0;
    const isSoon = item.daysRemaining >= 0 && item.daysRemaining <= 3;
    const statusClass = isOverdue ? 'is-overdue' : isSoon ? 'is-soon' : 'is-ok';

    const card = document.createElement('article');
    card.className = `supply-card ${statusClass}`;

    const top = document.createElement('div');
    top.className = 'supply-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'supply-title-wrap';

    const nameEl = document.createElement('h3');
    nameEl.className = 'supply-name';
    nameEl.textContent = item.name || '(名称なし)';

    const nextLine = document.createElement('p');
    nextLine.className = 'supply-next-line';
    nextLine.textContent = `次回交換：${formatJapaneseYMD(item.nextReplaceDate)}`;

    titleWrap.append(nameEl, nextLine);

    const badge = document.createElement('span');
    badge.className = `supply-days-badge ${statusClass}`;
    if (isOverdue) {
      badge.textContent = `期限切れ（${Math.abs(item.daysRemaining)}日超過）`;
    } else if (item.daysRemaining === 0) {
      badge.textContent = '今日が交換日！';
    } else {
      badge.textContent = `あと${item.daysRemaining}日`;
    }

    top.append(titleWrap, badge);

    const meta = document.createElement('div');
    meta.className = 'supply-meta';

    const lastSpan = document.createElement('span');
    lastSpan.textContent = `前回：${formatJapaneseYMD(item.lastReplacedDate)}`;

    const cycleSpan = document.createElement('span');
    cycleSpan.textContent = `周期：${item.intervalValue}${item.intervalUnit}`;

    const notifySpan = document.createElement('span');
    notifySpan.textContent = `通知：${item.notifyDaysBefore}日前`;

    meta.append(lastSpan, cycleSpan, notifySpan);

    const actions = document.createElement('div');
    actions.className = 'supply-actions';

    const replacedBtn = document.createElement('button');
    replacedBtn.type = 'button';
    replacedBtn.className = 'btn-replaced';
    replacedBtn.textContent = '✓ 交換した！';
    replacedBtn.addEventListener('click', () => handleMarkSupplyReplaced(item));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn-edit-supply';
    editBtn.textContent = '編集';
    editBtn.addEventListener('click', () => openSupplyModal(item));

    actions.append(replacedBtn, editBtn);

    card.append(top, meta, actions);
    frag.appendChild(card);
  });

  dom.suppliesList.replaceChildren(frag);
}

function updateSupplyNextPreview() {
  const lastDate = dom.supplyLastDate.value;
  const val = dom.supplyIntervalValue.value;
  const unit = dom.supplyIntervalUnit.value;
  const nextDate = calculateNextReplaceDate(lastDate, val, unit);
  dom.supplyNextPreview.textContent = nextDate
    ? `次回交換予定：${formatJapaneseYMD(nextDate)}`
    : '次回交換予定：—';
}

function openSupplyModal(item = null) {
  if (item) {
    dom.modalSupplyTitle.textContent = '備品を編集';
    dom.supplyId.value = item.id;
    dom.supplyName.value = item.name || '';
    dom.supplyLastDate.value = item.lastReplacedDate || getTodayYMD();
    dom.supplyIntervalValue.value = String(item.intervalValue || 1);
    dom.supplyIntervalUnit.value = normalizeIntervalUnit(item.intervalUnit);
    dom.supplyNotifyDays.value = String(
      item.notifyDaysBefore !== undefined ? item.notifyDaysBefore : 3
    );
    dom.btnDeleteSupply.hidden = false;
  } else {
    dom.modalSupplyTitle.textContent = '備品を追加';
    dom.supplyId.value = '';
    dom.supplyName.value = '';
    dom.supplyLastDate.value = getTodayYMD();
    dom.supplyIntervalValue.value = '1';
    dom.supplyIntervalUnit.value = 'か月';
    dom.supplyNotifyDays.value = '3';
    dom.btnDeleteSupply.hidden = true;
  }

  updateSupplyNextPreview();
  openModal(dom.modalSupply);
}

async function handleSaveSupply(e) {
  e.preventDefault();
  if (!db) return;

  const id = dom.supplyId.value;
  const name = dom.supplyName.value.trim();
  const lastReplacedDate = dom.supplyLastDate.value;
  const intervalValue = parseInt(dom.supplyIntervalValue.value, 10);
  const intervalUnit = dom.supplyIntervalUnit.value;
  const notifyDaysBefore = parseInt(dom.supplyNotifyDays.value, 10);

  if (!name || !lastReplacedDate || !Number.isFinite(intervalValue) || intervalValue < 1) {
    showToast('入力内容を確認してください');
    return;
  }

  const nextReplaceDate = calculateNextReplaceDate(
    lastReplacedDate,
    intervalValue,
    intervalUnit
  );

  const existing = id ? state.supplies.find((s) => s.id === id) : null;
  // 新規作成または最終交換日・次回交換日が変わった場合は通知済みフラグをリセット
  const lastNotifiedDate =
    existing && existing.nextReplaceDate === nextReplaceDate
      ? existing.lastNotifiedDate || ''
      : '';

  const payload = {
    name,
    lastReplacedDate,
    intervalValue,
    intervalUnit,
    nextReplaceDate,
    notifyDaysBefore: Number.isFinite(notifyDaysBefore) && notifyDaysBefore >= 0 ? notifyDaysBefore : 3,
    lastNotifiedDate,
    updatedAt: serverTimestamp()
  };

  try {
    if (id) {
      await updateDoc(doc(db, 'supplies', id), payload);
      showToast('備品を更新しました');
    } else {
      await addDoc(collection(db, 'supplies'), payload);
      showToast('備品を追加しました');
    }
    closeModal(dom.modalSupply);
  } catch (err) {
    console.error('備品保存エラー:', err);
    showToast('保存に失敗しました');
  }
}

async function handleMarkSupplyReplaced(item) {
  if (!db) return;
  const today = getTodayYMD();
  const nextReplaceDate = calculateNextReplaceDate(
    today,
    item.intervalValue,
    item.intervalUnit
  );

  try {
    await updateDoc(doc(db, 'supplies', item.id), {
      lastReplacedDate: today,
      nextReplaceDate,
      lastNotifiedDate: '',
      updatedAt: serverTimestamp()
    });
    showToast(`「${item.name}」の交換日を更新しました！`);
  } catch (err) {
    console.error('交換日更新エラー:', err);
    showToast('更新に失敗しました');
  }
}

async function handleDeleteSupply() {
  const id = dom.supplyId.value;
  if (!db || !id) return;
  if (!window.confirm('この備品を削除しますか？')) return;

  try {
    await deleteDoc(doc(db, 'supplies', id));
    closeModal(dom.modalSupply);
    showToast('備品を削除しました');
  } catch (err) {
    console.error('備品削除エラー:', err);
    showToast('削除に失敗しました');
  }
}

// ==========================================================================
// 4. プッシュ通知 (FCM) & 設定モーダル
// ==========================================================================
async function initForegroundMessaging() {
  try {
    const supported = await isMessagingSupported();
    if (!supported || !app) return;
    state.messaging = getMessaging(app);
    onMessage(state.messaging, (payload) => {
      const title =
        (payload.notification && payload.notification.title) ||
        (payload.data && payload.data.title) ||
        'お知らせ';
      const body =
        (payload.notification && payload.notification.body) ||
        (payload.data && payload.data.body) ||
        '';
      showToast(body ? `${title}：${body}` : title, 4500);
    });
  } catch (err) {
    console.warn('FCM フォアグラウンド初期化スキップ:', err);
  }
}

async function refreshNotificationStatus() {
  const hasBasicApis =
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  let fcmSupported = false;
  if (hasBasicApis) {
    try {
      fcmSupported = await isMessagingSupported();
    } catch (_) {
      fcmSupported = false;
    }
  }

  // iPhoneのSafariでホーム画面に追加していない場合
  if (isIOS() && !isStandaloneMode()) {
    setNotifUI(
      '非対応',
      'status-neutral',
      'iPhoneでプッシュ通知を受け取るには、Safariの共有メニューから「ホーム画面に追加」し、追加したアイコンから開いてください。',
      true,
      'プッシュ通知を受け取る'
    );
    return;
  }

  if (!hasBasicApis || !fcmSupported) {
    setNotifUI(
      '非対応',
      'status-neutral',
      'このブラウザまたは環境はプッシュ通知に対応していません。',
      true,
      'プッシュ通知を受け取る'
    );
    return;
  }

  const perm = Notification.permission;
  if (perm === 'denied') {
    setNotifUI(
      '未設定（ブロック中）',
      'status-danger',
      'ブラウザまたは端末の設定で通知がブロックされています。設定から通知を許可してください。',
      true,
      '通知がブロックされています'
    );
    return;
  }

  const savedToken = localStorage.getItem(LS_FCM_TOKEN);
  if (perm === 'granted' && savedToken) {
    setNotifUI(
      '許可済み',
      'status-ok',
      'この端末でプッシュ通知を受け取る設定が完了しています。',
      false,
      '通知トークンを再登録する'
    );
    return;
  }

  setNotifUI(
    '未設定',
    'status-warn',
    'ボタンを押して通知を許可すると、備品交換や予定のお知らせをスマホで受け取れます。',
    false,
    'プッシュ通知を受け取る'
  );
}

function setNotifUI(badgeText, badgeClass, helpText, disabled, btnText) {
  dom.notifStatusBadge.textContent = badgeText;
  dom.notifStatusBadge.className = `status-badge ${badgeClass}`;
  dom.notifHelpText.textContent = helpText;
  dom.btnEnableNotifications.disabled = disabled;
  dom.btnEnableNotifications.textContent = btnText;
}

async function syncFcmToken({ silent = false } = {}) {
  if (!db || !state.user) return false;

  if (!isVapidConfigured()) {
    if (!silent) {
      showToast('app.js の VAPID_KEY を設定してください', 3500);
    }
    return false;
  }

  try {
    const supported = await isMessagingSupported();
    if (!supported) {
      if (!silent) showToast('このブラウザはプッシュ通知に非対応です');
      return false;
    }

    if (!state.messaging) {
      state.messaging = getMessaging(app);
    }

    const swReg = (await registerServiceWorker()) || (await navigator.serviceWorker.ready);
    if (!swReg) {
      if (!silent) showToast('Service Workerの準備に失敗しました');
      return false;
    }

    const token = await getToken(state.messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: swReg
    });

    if (!token) {
      if (!silent) showToast('通知トークンの取得に失敗しました');
      return false;
    }

    const deviceId = getDeviceId();

    // 同じトークンが別ドキュメントに重複登録されていれば削除
    try {
      const dupSnap = await getDocs(
        query(collection(db, 'fcmTokens'), where('token', '==', token))
      );
      const batch = writeBatch(db);
      let hasDups = false;
      dupSnap.forEach((docSnap) => {
        if (docSnap.id !== deviceId) {
          batch.delete(docSnap.ref);
          hasDups = true;
        }
      });
      if (hasDups) await batch.commit();
    } catch (dupErr) {
      console.warn('重複トークン整理スキップ:', dupErr);
    }

    // 端末IDごとに1ドキュメントで上書き保存
    await setDoc(doc(db, 'fcmTokens', deviceId), {
      token,
      email: state.user.email || '',
      updatedAt: serverTimestamp()
    });

    localStorage.setItem(LS_FCM_TOKEN, token);
    await refreshNotificationStatus();
    if (!silent) {
      showToast('プッシュ通知を有効にしました！');
    }
    return true;
  } catch (err) {
    console.error('FCM トークン登録エラー:', err);
    if (!silent) {
      showToast('通知の登録に失敗しました。Firebase設定を確認してください。', 3500);
    }
    return false;
  }
}

async function handleEnableNotifications() {
  if (!('Notification' in window)) {
    showToast('この環境は通知に非対応です');
    return;
  }

  dom.btnEnableNotifications.disabled = true;
  dom.btnEnableNotifications.textContent = '設定中...';

  try {
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }

    if (permission !== 'granted') {
      await refreshNotificationStatus();
      showToast('通知が許可されませんでした');
      return;
    }

    await syncFcmToken({ silent: false });
  } catch (err) {
    console.error('通知許可リクエストエラー:', err);
    showToast('通知の設定に失敗しました');
  } finally {
    await refreshNotificationStatus();
  }
}

// ==========================================================================
// イベントリスナー登録
// ==========================================================================
function bindEvents() {
  // ログイン・ログアウト
  dom.btnGoogleLogin.addEventListener('click', handleGoogleLogin);
  dom.btnLogout.addEventListener('click', handleLogout);

  // 設定モーダル
  dom.btnOpenSettings.addEventListener('click', () => {
    refreshNotificationStatus();
    openModal(dom.modalSettings);
  });
  dom.btnEnableNotifications.addEventListener('click', handleEnableNotifications);

  // モーダル閉じる（×ボタン＆背景クリック＆Escapeキー）
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.closeModal);
      if (target) closeModal(target);
    });
  });

  [dom.modalEvent, dom.modalFrequent, dom.modalSupply, dom.modalSettings].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal(dom.modalEvent);
      closeModal(dom.modalFrequent);
      closeModal(dom.modalSupply);
      closeModal(dom.modalSettings);
    }
  });

  // 下部タブ切替
  dom.navTabs.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // FAB（現在のタブに応じて追加モーダルを開く）
  dom.fabAdd.addEventListener('click', () => {
    if (state.activeTab === 'calendar') {
      openEventModal(null);
    } else if (state.activeTab === 'supplies') {
      openSupplyModal(null);
    }
  });

  // --- カレンダー ---
  dom.btnPrevMonth.addEventListener('click', () => {
    state.calMonth -= 1;
    if (state.calMonth < 0) {
      state.calMonth = 11;
      state.calYear -= 1;
    }
    renderCalendar();
  });

  dom.btnNextMonth.addEventListener('click', () => {
    state.calMonth += 1;
    if (state.calMonth > 11) {
      state.calMonth = 0;
      state.calYear += 1;
    }
    renderCalendar();
  });

  dom.btnToday.addEventListener('click', () => {
    const today = new Date();
    state.calYear = today.getFullYear();
    state.calMonth = today.getMonth();
    state.selectedDate = formatYMD(today);
    renderCalendar();
  });

  dom.calViewButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.calView = btn.dataset.calView;
      dom.calViewButtons.forEach((b) =>
        b.classList.toggle('active', b.dataset.calView === state.calView)
      );
      renderCalendar();
    });
  });

  dom.calendarGrid.addEventListener('click', (e) => {
    const cell = e.target.closest('.cal-cell');
    if (!cell || !cell.dataset.date) return;
    const ymd = cell.dataset.date;
    state.selectedDate = ymd;
    const parsed = parseYMD(ymd);
    if (parsed && parsed.getMonth() !== state.calMonth) {
      state.calYear = parsed.getFullYear();
      state.calMonth = parsed.getMonth();
    }
    renderCalendar();
  });

  dom.btnAddEventInline.addEventListener('click', () => openEventModal(null));
  dom.eventForm.addEventListener('submit', handleSaveEvent);
  dom.btnDeleteEvent.addEventListener('click', handleDeleteEvent);

  // --- 買い物リスト ---
  dom.shoppingAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = dom.shoppingInput.value.trim();
    if (!text) return;
    dom.shoppingInput.value = '';
    await addShoppingItem(text, false);
  });

  dom.btnEditFrequent.addEventListener('click', openFrequentModal);
  dom.frequentAddForm.addEventListener('submit', handleAddFrequentItem);
  dom.btnSeedFrequent.addEventListener('click', handleSeedFrequentItems);
  dom.btnClearChecked.addEventListener('click', handleClearCheckedShopping);

  // --- 備品交換 ---
  dom.supplyLastDate.addEventListener('input', updateSupplyNextPreview);
  dom.supplyIntervalValue.addEventListener('input', updateSupplyNextPreview);
  dom.supplyIntervalUnit.addEventListener('change', updateSupplyNextPreview);
  dom.supplyForm.addEventListener('submit', handleSaveSupply);
  dom.btnDeleteSupply.addEventListener('click', handleDeleteSupply);
}

// 起動
initApp();
