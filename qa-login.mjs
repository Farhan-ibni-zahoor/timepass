export default async function run(page) {
  await page.waitForFunction(() => /Live menu loaded/.test(document.body.innerText), null, { timeout: 25000 });
  await page.waitForSelector('#preloader.done', { state: 'attached', timeout: 15000 });
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    users.push({ uid: 'g_test', name: 'Test User', email: 't@example.com', phone: '9876543210', addresses: [], created: Date.now() });
    session = { uid: 'g_test', phone: '9876543210', email: 't@example.com', cloudToken: '' };
    cart = [{ id: 1, name: 'Mutton Rogan Josh', price: 320, qty: 1, img: '01_mutton_rogan_josh.jpg', variant: 'Full' }];
    openCheckout();
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => { document.querySelector('#checkoutModal .modal-card').scrollTop = 99999; });
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'qa-checkout-cod.png' });
  const payInfo = await page.evaluate(() => {
    const vis = el => !!(el && el.offsetParent !== null && getComputedStyle(el).display !== 'none');
    const m = document.getElementById('checkoutModal');
    return { cod: vis(document.getElementById('payCod')), online: vis(document.getElementById('payOnline')), razorpayText: /razorpay/i.test(m.innerText), pay: selPayMethod };
  });
  await page.evaluate(() => { closeAll(); settings.razorpayKeyId = 'rzp_test_abc123'; openCheckout(); document.querySelector('#checkoutModal .modal-card').scrollTop = 99999; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'qa-checkout-key.png' });
  await page.evaluate(() => { closeAll(); settings.razorpayKeyId = ''; });
  await page.evaluate(() => openAuth());
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'qa-login.png' });
  return payInfo;
}
