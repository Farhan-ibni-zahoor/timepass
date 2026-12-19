export default async function run(page) {
  await page.setViewportSize({ width: 420, height: 900 });
  const logs = [];
  page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
  page.on('response', async r => {
    if (r.url().includes('/api/')) {
      let t = ''; try { t = (await r.text()).slice(0, 140); } catch (e) {}
      logs.push('RESP ' + r.status() + ' ' + r.request().method() + ' ' + r.url().replace('http://localhost:8098', '') + ' => ' + t);
    }
  });
  await page.goto('http://localhost:8098/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  // 1) simulate a stale-session customer: inject a session with a bogus token, reload
  await page.evaluate(() => {
    const s = { uid: 'p_9876543210', phone: '9876543210', email: 'x@y.z', name: 'Stale User', created: Date.now(), cloudToken: 'deadbeef' };
    localStorage.setItem('tp_session', JSON.stringify(s));
    localStorage.setItem('tp_users', JSON.stringify([{ uid: s.uid, name: s.name, phone: s.phone, email: s.email, addresses: [], created: s.created }]));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  const afterStale = await page.evaluate(() => ({ session: !!session, toast: document.getElementById('toasts').innerText.replace(/\n/g, ' | '), loginBtnVisible: getComputedStyle(document.getElementById('loginBtn')).display }));

  // 2) admin login then corrupt the admin token to simulate a redeploy with new OTP_SECRET
  await page.evaluate(() => openAdmin());
  await page.waitForTimeout(400);
  await page.fill('#admPass', 'timepasstimepass');
  await page.evaluate(() => document.querySelector('.admin-login .btn-acc').click());
  await page.waitForTimeout(2500);
  const loggedIn = await page.evaluate(() => ({ authed: adminAuthed, orders: orders.length, users: users.length, toast: document.getElementById('toasts').innerText.replace(/\n/g, ' | ') }));
  // corrupt token then click Orders tab
  await page.evaluate(() => { CLOUD.admin = 'invalid-token'; });
  await page.evaluate(() => { adminTab = 'orders'; renderAdmin('orders'); });
  await page.waitForTimeout(2000);
  const afterCorrupt = await page.evaluate(() => ({ authed: adminAuthed, hasLogin: !!document.getElementById('admPass'), msg: document.querySelector('.admin-login') ? document.querySelector('.admin-login').innerText.replace(/\n/g, ' | ').slice(0, 160) : '(no login form)', toast: document.getElementById('toasts').innerText.replace(/\n/g, ' | ') }));

  return { afterStale, loggedIn, afterCorrupt, logs: logs.slice(0, 30) };
}
