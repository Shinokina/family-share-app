const admin = require('firebase-admin');

// GitHub Secretsから秘密鍵を読み込む
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();
const messaging = admin.messaging();

// 日本時間（JST）で今日の日付を 'YYYY-MM-DD' で取得
function getTodayJST() {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

// 'YYYY-MM-DD' 同士の日数差を計算 (target - base)
function diffDays(baseStr, targetStr) {
  const base = new Date(`${baseStr}T00:00:00Z`);
  const target = new Date(`${targetStr}T00:00:00Z`);
  return Math.round((target - base) / (1000 * 60 * 60 * 24));
}

async function main() {
  const today = getTodayJST();
  console.log(`チェック開始（JST今日）: ${today}`);

  const suppliesSnap = await db.collection('supplies').get();
  const targets = [];

  suppliesSnap.forEach((doc) => {
    const data = doc.data();
    if (!data.nextReplaceDate) return;

    const notifyBefore =
      typeof data.notifyDaysBefore === 'number' ? data.notifyDaysBefore : 3;
    const daysLeft = diffDays(today, data.nextReplaceDate);

    // 「指定日数前（初期値3日前）」で、今日まだ通知していないものを抽出
    if (daysLeft === notifyBefore && data.lastNotifiedDate !== today) {
      targets.push({ id: doc.id, name: data.name || '備品', daysLeft });
    }
  });

  if (targets.length === 0) {
    console.log('本日の通知対象はありません。');
    return;
  }

  // 登録されている通知先（夫婦のスマホ）を取得
  const tokensSnap = await db.collection('fcmTokens').get();
  const tokenDocs = [];
  tokensSnap.forEach((doc) => {
    const data = doc.data();
    if (data.token) {
      tokenDocs.push({ id: doc.id, token: data.token });
    }
  });

  if (tokenDocs.length === 0) {
    console.log('通知先トークンが登録されていません。');
    return;
  }

  const names = targets.map((t) => `${t.name}（あと${t.daysLeft}日）`).join('、');
  const title = '備品交換のお知らせ';
  const body = `もうすぐ交換時期です：${names}`;

  const response = await messaging.sendEachForMulticast({
    tokens: tokenDocs.map((t) => t.token),
    notification: { title, body },
  });

  console.log(`送信完了: 成功 ${response.successCount} / 失敗 ${response.failureCount}`);

  // 使えなくなった古いトークンがあれば掃除する
  const deletePromises = [];
  response.responses.forEach((res, idx) => {
    if (!res.success) {
      const code = res.error?.code || '';
      if (
        code === 'messaging/invalid-registration-token' ||
        code === 'messaging/registration-token-not-registered'
      ) {
        deletePromises.push(db.collection('fcmTokens').doc(tokenDocs[idx].id).delete());
      }
    }
  });
  await Promise.all(deletePromises);

  // 通知済みフラグを更新（二重送信防止）
  if (response.successCount > 0) {
    const batch = db.batch();
    targets.forEach((t) => {
      batch.update(db.collection('supplies').doc(t.id), { lastNotifiedDate: today });
    });
    await batch.commit();
  }
}

main().catch((err) => {
  console.error('エラーが発生しました:', err);
  process.exit(1);
});
