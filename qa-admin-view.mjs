export default async function run(page) {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto('http://localhost:8098/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  // Admin login
  await page.evaluate(() => openAdmin());
  await page.waitForTimeout(400);
  await page.fill('#admPass', 'timepasstimepass');
  await page.evaluate(() => document.querySelector('.admin-login .btn-acc').click());
  await page.waitForTimeout(3000);
  const adm = await page.evaluate(() => ({ authed: adminAuthed, orders: orders.length, users: users.length, tab: adminTab, toast: document.getElementById('toasts').innerText.replace(/\n/g, ' | ') }));
  const tabCounts = await page.evaluate(() => ({
    dash: document.getElementById('adminView').innerText.match(/Total Orders[\s\S]{0,40}/)?.[0],
    body: document.getElementById('adminView').innerText.slice(0, 500)
  }));
  return { adm, tabCounts };
}
