import assert from 'node:assert/strict';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3010';
const DB_PATH = process.env.GAMEZONE_DB_PATH || 'data/verify-e2e-v2.db';

function extractCookie(setCookieHeader, name) {
  if (!setCookieHeader) return null;
  const parts = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of parts) {
    const seg = raw.split(';')[0];
    if (seg.startsWith(`${name}=`)) return seg;
  }
  return null;
}

async function reqJson(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : res.headers.get('set-cookie');
  return { status: res.status, json, setCookie };
}

async function runTests() {
  console.log('1) Checking unauthenticated guards & 7 exact gaming stations...');
  const unauthBootstrap = await reqJson('/api/bootstrap');
  assert.equal(unauthBootstrap.status, 401, 'Admin bootstrap must require auth');
  const unauthPortal = await reqJson('/api/portal/me');
  assert.equal(unauthPortal.status, 401, 'Portal /me must require customer auth');

  const publicStations = await reqJson('/api/portal/stations');
  assert.equal(publicStations.status, 200);
  const expectedNames = [
    'PS5 Station 01',
    'PS5 Station 02',
    'PS5 Station 03',
    'PS5 Station 04',
    'PC Station 01',
    'PC with Steering Wheel Station 01',
    'VR Headset Station 01',
  ];
  const actualNames = publicStations.json.stations.map((s) => s.name);
  assert.deepEqual(actualNames, expectedNames, 'Must have ONLY the 7 exact stations');

  console.log('2) Logging in as owner & confirming zero dummy customers/bookings...');
  const staffLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'owner@gamezone.in', password: 'demo123' }),
  });
  assert.equal(staffLogin.status, 200);
  const staffCookie = extractCookie(staffLogin.setCookie, 'gz_staff_session');
  assert.ok(staffCookie, 'Staff session cookie must be issued');

  const initCusts = await reqJson('/api/customers', { cookie: staffCookie });
  assert.equal(initCusts.json.customers.length, 0, 'Must have zero dummy customers');
  const initBookings = await reqJson('/api/bookings', { cookie: staffCookie });
  assert.equal(initBookings.json.bookings.length, 0, 'Must have zero dummy bookings');

  console.log('3) Testing strict 10-digit phone validation, customer auto-creation & mobile deduplication...');
  for (const badPhone of ['987654321', '9876543210123']) {
    const badSes = await reqJson('/api/sessions', {
      method: 'POST',
      cookie: staffCookie,
      body: JSON.stringify({
        stationIds: ['stn_ps5_1'],
        customerName: 'Invalid Phone',
        customerMobile: badPhone,
        playerCount: 1,
        sessionType: 'paid',
        billingMode: 'fixed',
        plannedDurationMinutes: 60,
      }),
    });
    assert.equal(badSes.status, 400, `Sessions must reject non-10-digit phone ${badPhone}`);

    const badBk = await reqJson('/api/bookings', {
      method: 'POST',
      cookie: staffCookie,
      body: JSON.stringify({
        stationIds: ['stn_ps5_1'],
        customerName: 'Invalid Phone',
        customerMobile: badPhone,
        playerCount: 1,
        scheduledStartAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
        durationMinutes: 60,
      }),
    });
    assert.equal(badBk.status, 400, `Bookings must reject non-10-digit phone ${badPhone}`);

    const badOtp = await reqJson('/api/portal/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ mobileNumber: badPhone, purpose: 'register' }),
    });
    assert.equal(badOtp.status, 400, `Portal OTP must reject non-10-digit phone ${badPhone}`);
  }

  const start1 = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Rohan Sharma',
      customerMobile: '+91 98765-43210',
      playerCount: 2,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 60,
    }),
  });
  assert.equal(start1.status, 201);
  const ses1Id = start1.json.sessions[0].id;
  const custId = start1.json.customer.id;

  const start2 = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_2'],
      customerName: 'Rohan S',
      customerMobile: '09876543210',
      playerCount: 3,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 120,
    }),
  });
  assert.equal(start2.status, 201);
  assert.equal(start2.json.customer.id, custId, 'Same normalized mobile must reuse existing customer');
  const ses2Id = start2.json.sessions[0].id;

  const custsAfter = await reqJson('/api/customers', { cookie: staffCookie });
  assert.equal(custsAfter.json.customers.length, 1, 'No duplicate customer profiles allowed');

  console.log('4) Testing cancelled & unpaid exclusions, payment settlement, and 7h/14h/21h loyalty milestones...');
  // Start & cancel a session on PC Station 01 -> must NOT count
  const startCancel = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_pc_1'],
      customerName: 'Rohan Sharma',
      customerMobile: '9876543210',
      playerCount: 1,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 180,
    }),
  });
  assert.equal(startCancel.status, 201);
  const cancelRes = await reqJson(`/api/sessions/${startCancel.json.sessions[0].id}`, {
    method: 'PATCH',
    cookie: staffCookie,
    body: JSON.stringify({ action: 'cancel', cancelReason: 'Player left' }),
  });
  assert.equal(cancelRes.status, 200);

  // Checkout ses1 as UNPAID -> must NOT count toward loyalty yet
  const checkoutUnpaid = await reqJson(`/api/sessions/${ses1Id}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({ paidAmount: 0, paymentMethod: 'cash' }),
  });
  assert.equal(checkoutUnpaid.status, 200);
  assert.equal(checkoutUnpaid.json.unlockedRewards.length, 0);

  let lookup = await reqJson('/api/customers/lookup?mobile=9876543210', { cookie: staffCookie });
  assert.equal(lookup.json.customer.current_month_paid_minutes, 0, 'Unpaid session must not count');

  // Settle ses1 payment -> should credit 60m
  const settle1 = await reqJson(`/api/sessions/${ses1Id}/payments`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({ amount: checkoutUnpaid.json.session.final_amount, method: 'upi' }),
  });
  assert.equal(settle1.status, 200);

  // Checkout ses2 as paid -> credits 120m (total 180m = 3h)
  const checkout2 = await reqJson(`/api/sessions/${ses2Id}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({ paidAmount: 500, paymentMethod: 'cash' }),
  });
  assert.equal(checkout2.status, 200);

  lookup = await reqJson('/api/customers/lookup?mobile=9876543210', { cookie: staffCookie });
  assert.equal(lookup.json.customer.current_month_paid_minutes, 180);

  // Cross 7h (add 240m -> 420m)
  const s4h = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Rohan Sharma',
      customerMobile: '9876543210',
      playerCount: 1,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 240,
    }),
  });
  const c4h = await reqJson(`/api/sessions/${s4h.json.sessions[0].id}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({ paidAmount: 1000, paymentMethod: 'upi' }),
  });
  assert.equal(c4h.json.unlockedRewards.length, 1, 'Crossing 7h must unlock 3h free reward');
  assert.equal(c4h.json.unlockedRewards[0].awarded_minutes, 180);

  // Cross 14h (add 420m -> 840m) and 21h (add 420m -> 1260m)
  for (const expectedTotalFree of [360, 540]) {
    const sx = await reqJson('/api/sessions', {
      method: 'POST',
      cookie: staffCookie,
      body: JSON.stringify({
        stationIds: ['stn_ps5_1'],
        customerName: 'Rohan Sharma',
        customerMobile: '9876543210',
        playerCount: 1,
        sessionType: 'paid',
        billingMode: 'fixed',
        plannedDurationMinutes: 420,
      }),
    });
    // Reject non-cash/non-upi payment methods on checkout
    const badMethodCheckout = await reqJson(`/api/sessions/${sx.json.sessions[0].id}/checkout`, {
      method: 'POST',
      cookie: staffCookie,
      body: JSON.stringify({ paidAmount: 2000, paymentMethod: 'card' }),
    });
    assert.equal(badMethodCheckout.status, 400, 'Non-cash/UPI payment method must be rejected');

    const cx = await reqJson(`/api/sessions/${sx.json.sessions[0].id}/checkout`, {
      method: 'POST',
      cookie: staffCookie,
      body: JSON.stringify({ paidAmount: 2000, paymentMethod: 'upi' }),
    });
    assert.equal(cx.json.unlockedRewards.length, 1);
    const l = await reqJson('/api/customers/lookup?mobile=9876543210', { cookie: staffCookie });
    assert.equal(l.json.customer.free_minutes_earned, expectedTotalFree);
  }

  console.log('4b) Testing split Cash + UPI checkout, partial split, over-payment guard, and daily closing totals...');
  const splitStart1 = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Split Tester',
      customerMobile: '9111222333',
      playerCount: 1,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 60,
    }),
  });
  assert.equal(splitStart1.status, 201);
  const splitSes1 = splitStart1.json.sessions[0].id;
  const splitPreview1 = await reqJson(`/api/sessions/${splitSes1}/checkout`, { cookie: staffCookie });
  const payable1 = splitPreview1.json.preview.calculation.baseAmount; // 180
  assert.ok(payable1 >= 100);

  const overSplit = await reqJson(`/api/sessions/${splitSes1}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      payments: [
        { method: 'cash', amount: payable1 },
        { method: 'upi', amount: 50 },
      ],
    }),
  });
  assert.equal(overSplit.status, 400, 'Split payment exceeding final payable must be rejected');

  const partialSplit = await reqJson(`/api/sessions/${splitSes1}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      payments: [
        { method: 'cash', amount: 50 },
        { method: 'upi', amount: 50, referenceNote: 'UPI-PART-1' },
      ],
    }),
  });
  assert.equal(partialSplit.status, 200);
  assert.equal(partialSplit.json.session.payment_status, 'partial');
  assert.equal(partialSplit.json.session.paid_amount, 100);
  assert.equal(partialSplit.json.receipt.payments.length, 2);

  const splitStart2 = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Split Tester',
      customerMobile: '9111222333',
      playerCount: 1,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 60,
    }),
  });
  assert.equal(splitStart2.status, 201);
  const splitSes2 = splitStart2.json.sessions[0].id;
  const splitPreview2 = await reqJson(`/api/sessions/${splitSes2}/checkout`, { cookie: staffCookie });
  const payable2 = splitPreview2.json.preview.calculation.baseAmount;
  const cashPart = Math.floor(payable2 / 2);
  const upiPart = payable2 - cashPart;

  const reportBefore = await reqJson('/api/reports/daily-closing', { cookie: staffCookie });
  const fullSplit = await reqJson(`/api/sessions/${splitSes2}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      payments: [
        { method: 'cash', amount: cashPart },
        { method: 'upi', amount: upiPart, referenceNote: 'UPI-SPLIT-2' },
      ],
    }),
  });
  assert.equal(fullSplit.status, 200);
  assert.equal(fullSplit.json.session.payment_status, 'paid');
  assert.equal(fullSplit.json.session.paid_amount, payable2);
  assert.equal(fullSplit.json.receipt.payments.length, 2);

  const reportAfter = await reqJson('/api/reports/daily-closing', { cookie: staffCookie });
  assert.equal(reportAfter.json.cashReceived - reportBefore.json.cashReceived, cashPart);
  assert.equal(reportAfter.json.upiReceived - reportBefore.json.upiReceived, upiPart);

  console.log('5) Testing free reward partial redemption, over-balance rejection, & cancellation restore...');
  const overFree = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Rohan Sharma',
      customerMobile: '9876543210',
      playerCount: 1,
      sessionType: 'free_reward',
      billingMode: 'fixed',
      plannedDurationMinutes: 600,
    }),
  });
  assert.equal(overFree.status, 400, 'Must reject redeeming more than available free balance');

  const freeStart = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Rohan Sharma',
      customerMobile: '9876543210',
      playerCount: 1,
      sessionType: 'free_reward',
      billingMode: 'fixed',
      plannedDurationMinutes: 90,
    }),
  });
  assert.equal(freeStart.status, 201);
  // Cancel -> restores balance to 540
  await reqJson(`/api/sessions/${freeStart.json.sessions[0].id}`, {
    method: 'PATCH',
    cookie: staffCookie,
    body: JSON.stringify({ action: 'cancel', cancelReason: 'Changed mind' }),
  });
  lookup = await reqJson('/api/customers/lookup?mobile=9876543210', { cookie: staffCookie });
  assert.equal(lookup.json.customer.remaining_free_minutes, 540);

  // Redeem 30m out of 60m allocated free session
  const freePartial = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_ps5_1'],
      customerName: 'Rohan Sharma',
      customerMobile: '9876543210',
      playerCount: 1,
      sessionType: 'free_reward',
      billingMode: 'fixed',
      plannedDurationMinutes: 60,
    }),
  });
  const freeCheckout = await reqJson(`/api/sessions/${freePartial.json.sessions[0].id}/checkout`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({ redeemedFreeMinutes: 30 }),
  });
  assert.equal(freeCheckout.status, 200);
  assert.equal(freeCheckout.json.session.final_amount, 0, 'Free reward session must charge ₹0');

  lookup = await reqJson('/api/customers/lookup?mobile=9876543210', { cookie: staffCookie });
  assert.equal(lookup.json.customer.remaining_free_minutes, 510);
  assert.equal(
    lookup.json.customer.current_month_paid_minutes,
    1260,
    'Free session must NOT add to monthly loyalty progress'
  );

  console.log('6) Testing monthly reset rule (IST) while preserving unused earned free hours...');
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const rawDb = new DatabaseSync(DB_PATH);
  const nowIso = new Date().toISOString();
  rawDb
    .prepare(
      `INSERT INTO customers (id, customer_code, full_name, mobile_number, created_at, updated_at)
       VALUES ('cust_reset_test', 'CUST-9999', 'Priya Reset', '9998887776', ?, ?)`
    )
    .run(nowIso, nowIso);
  rawDb
    .prepare(
      `INSERT INTO loyalty_monthly_progress (id, customer_id, month_key, paid_minutes, milestones_awarded, updated_at)
       VALUES ('lmp_prev', 'cust_reset_test', '2026-10', 420, 1, ?)`
    )
    .run(nowIso);
  rawDb
    .prepare(
      `INSERT INTO loyalty_rewards (id, customer_id, month_key, milestone_index, milestone_key, qualifying_minutes, awarded_minutes, earned_at, created_at)
       VALUES ('rew_prev', 'cust_reset_test', '2026-10', 1, 'cust_reset_test:2026-10:m1', 420, 180, ?, ?)`
    )
    .run(nowIso, nowIso);
  rawDb.close();

  const resetLookup = await reqJson('/api/customers/lookup?mobile=9998887776', { cookie: staffCookie });
  assert.equal(
    resetLookup.json.customer.current_month_paid_minutes,
    0,
    'Previous month progress must NOT carry over to current month'
  );
  assert.equal(
    resetLookup.json.customer.remaining_free_minutes,
    180,
    'Previously earned unused free hours MUST persist across monthly reset'
  );

  console.log('7) Testing customer portal OTP registration, linking, and auth isolation...');
  const otpRes = await reqJson('/api/portal/auth/otp/send', {
    method: 'POST',
    body: JSON.stringify({ mobileNumber: '+91 98765 43210', purpose: 'register' }),
  });
  assert.equal(otpRes.status, 200);
  assert.ok(otpRes.json.devOtp, 'Dev OTP returned in local mode');

  const regRes = await reqJson('/api/portal/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      fullName: 'Rohan Sharma',
      mobileNumber: '9876543210',
      password: 'player123',
      otp: otpRes.json.devOtp,
    }),
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.json.customer.id, custId, 'Portal registration must link existing customer profile');
  const custCookie = extractCookie(regRes.setCookie, 'gz_customer_session');
  assert.ok(custCookie);

  // Confirm customer cookie cannot access admin API
  const forbiddenAdmin = await reqJson('/api/customers', { cookie: custCookie });
  assert.equal(forbiddenAdmin.status, 401, 'Customer cookie must NOT authorize admin routes');

  const myRewards = await reqJson('/api/portal/rewards', { cookie: custCookie });
  assert.equal(myRewards.status, 200);
  assert.equal(myRewards.json.monthlyPaidMinutes, 1260);
  assert.equal(myRewards.json.availableFreeMinutes, 510);

  console.log('7b) Testing customer portal OTP login for admin-created customer without portal registration...');
  const deskStart = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_pc_1'],
      customerName: 'Admin Created Player',
      customerMobile: '9123456780',
      playerCount: 1,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 60,
    }),
  });
  assert.equal(deskStart.status, 201);
  const deskCustomerId = deskStart.json.customer.id;

  const deskLoginOtpSend = await reqJson('/api/portal/auth/otp/send', {
    method: 'POST',
    body: JSON.stringify({ mobileNumber: '9123456780', purpose: 'login' }),
  });
  assert.equal(deskLoginOtpSend.status, 200, 'Admin-created customer must be able to request login OTP');
  assert.ok(deskLoginOtpSend.json.devOtp, 'Dev OTP must be returned for admin-created customer login');

  const deskLoginOtpRes = await reqJson('/api/portal/auth/login-otp', {
    method: 'POST',
    body: JSON.stringify({ mobileNumber: '9123456780', otp: deskLoginOtpSend.json.devOtp }),
  });
  assert.equal(deskLoginOtpRes.status, 200, 'Admin-created customer must log in via OTP');
  assert.equal(deskLoginOtpRes.json.customer.id, deskCustomerId);
  assert.ok(extractCookie(deskLoginOtpRes.setCookie, 'gz_customer_session'));

  // Clean up pc station session so later steps have clean state
  await reqJson(`/api/sessions/${deskStart.json.sessions[0].id}`, {
    method: 'PATCH',
    cookie: staffCookie,
    body: JSON.stringify({ action: 'cancel', cancelReason: 'E2E cleanup' }),
  });

  console.log('8) Testing online booking availability, concurrent double-booking prevention, & check-in...');
  // Tomorrow IST date key
  const tomorrowMs = Date.now() + 24 * 60 * 60_000;
  const tomorrowKey = new Date(tomorrowMs + 5.5 * 3600_000).toISOString().slice(0, 10);
  const availRes = await reqJson(
    `/api/portal/availability?stationId=stn_vr_1&date=${tomorrowKey}&duration=60`
  );
  assert.equal(availRes.status, 200);
  const targetSlot = availRes.json.slots.find((s) => s.available);
  assert.ok(targetSlot, 'Must find an available slot tomorrow');

  // Fire 2 concurrent booking requests for the exact same station & slot
  const [bkA, bkB] = await Promise.all([
    reqJson('/api/portal/bookings', {
      method: 'POST',
      cookie: custCookie,
      body: JSON.stringify({
        stationId: 'stn_vr_1',
        scheduledStartAt: targetSlot.startIso,
        durationMinutes: 60,
        playerCount: 2,
      }),
    }),
    reqJson('/api/portal/bookings', {
      method: 'POST',
      cookie: custCookie,
      body: JSON.stringify({
        stationId: 'stn_vr_1',
        scheduledStartAt: targetSlot.startIso,
        durationMinutes: 60,
        playerCount: 2,
      }),
    }),
  ]);
  const statuses = [bkA.status, bkB.status].sort();
  assert.deepEqual(statuses, [201, 409], 'Concurrent booking must allow 1 and reject duplicate with 409');
  const wonBooking = bkA.status === 201 ? bkA.json.booking : bkB.json.booking;

  // Confirm & Check-in booking from admin
  const confirmRes = await reqJson(`/api/bookings/${wonBooking.id}`, {
    method: 'PATCH',
    cookie: staffCookie,
    body: JSON.stringify({ status: 'confirmed' }),
  });
  assert.equal(confirmRes.status, 200);

  const checkInRes = await reqJson(`/api/bookings/${wonBooking.id}/check-in`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({}),
  });
  assert.equal(checkInRes.status, 201);
  assert.equal(checkInRes.json.session.customer_id, custId, 'Check-in must reuse customer without duplicate');

  // Duplicate check-in must fail 409
  const dupCheckIn = await reqJson(`/api/bookings/${wonBooking.id}/check-in`, {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({}),
  });
  assert.equal(dupCheckIn.status, 409);

  console.log('8b) Testing station maintenance auto-history and blocking booking/renting...');
  const setMaint = await reqJson('/api/stations/stn_sim_1', {
    method: 'PATCH',
    cookie: staffCookie,
    body: JSON.stringify({ status: 'maintenance' }),
  });
  assert.equal(setMaint.status, 200);

  const maintList1 = await reqJson('/api/maintenance', { cookie: staffCookie });
  assert.equal(maintList1.status, 200);
  const openSimMaint = maintList1.json.records.find(
    (r) => r.station_id === 'stn_sim_1' && r.status !== 'completed'
  );
  assert.ok(openSimMaint, 'Setting station to maintenance must create an open maintenance record');

  // Renting on maintenance station must fail 409
  const rentMaint = await reqJson('/api/sessions', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_sim_1'],
      customerName: 'Maint Block Test',
      customerMobile: '9876543210',
      playerCount: 1,
      sessionType: 'paid',
      billingMode: 'fixed',
      plannedDurationMinutes: 60,
    }),
  });
  assert.equal(rentMaint.status, 409, 'Renting on a maintenance station must be rejected');

  // Availability on maintenance station must mark slots unavailable with reason=maintenance
  const maintAvail = await reqJson(
    `/api/portal/availability?stationId=stn_sim_1&date=${tomorrowKey}&duration=60`
  );
  assert.equal(maintAvail.status, 200);
  assert.ok(
    maintAvail.json.slots.every((s) => !s.available && (s.reason === 'maintenance' || s.reason === 'past')),
    'All slots on maintenance station must be unavailable'
  );

  // Admin booking on maintenance station must fail 409
  const adminMaintBook = await reqJson('/api/bookings', {
    method: 'POST',
    cookie: staffCookie,
    body: JSON.stringify({
      stationIds: ['stn_sim_1'],
      customerName: 'Maint Block Test',
      customerMobile: '9876543210',
      playerCount: 1,
      scheduledStartAt: targetSlot.startIso,
      durationMinutes: 60,
    }),
  });
  assert.equal(adminMaintBook.status, 409, 'Admin booking on maintenance station must be rejected');

  // Customer portal booking on maintenance station must fail 409
  const portalMaintBook = await reqJson('/api/portal/bookings', {
    method: 'POST',
    cookie: custCookie,
    body: JSON.stringify({
      stationId: 'stn_sim_1',
      scheduledStartAt: targetSlot.startIso,
      durationMinutes: 60,
      playerCount: 1,
    }),
  });
  assert.equal(portalMaintBook.status, 409, 'Customer portal booking on maintenance station must be rejected');

  // Restoring station to available must complete its maintenance record
  const setAvail = await reqJson('/api/stations/stn_sim_1', {
    method: 'PATCH',
    cookie: staffCookie,
    body: JSON.stringify({ status: 'available' }),
  });
  assert.equal(setAvail.status, 200);

  const maintList2 = await reqJson('/api/maintenance', { cookie: staffCookie });
  const updatedRec = maintList2.json.records.find((r) => r.id === openSimMaint.id);
  assert.equal(updatedRec?.status, 'completed', 'Restoring station to available must complete maintenance record');

  console.log('9) Verifying booking policy permissions, configured slots and manual shift routes...');
  const policyPath = '/api/booking-policy';
  assert.equal((await reqJson(policyPath, { cookie: custCookie })).status, 401);
  const policyResponse = await reqJson(policyPath, { cookie: staffCookie });
  assert.equal(policyResponse.status, 200);
  const originalPolicy = policyResponse.json.policy;
  const policy = { ...originalPolicy, booking_customer_shifts: true, booking_slot_interval_minutes: 15 };
  const savePolicy = (value) => reqJson(policyPath, {
    method: 'PUT', cookie: staffCookie, body: JSON.stringify(value),
  });
  assert.equal((await savePolicy({ ...policy, booking_close_hour: policy.booking_open_hour })).status, 400);
  assert.equal((await savePolicy(policy)).status, 200);

  const availability = await reqJson(`/api/portal/availability?stationId=stn_ps5_1&date=${tomorrowKey}&duration=60`);
  assert.equal(availability.status, 200);
  assert.ok(availability.json.slots.some((slot) => slot.timeHHMM.endsWith(':15')));
  const firstSlot = availability.json.slots.find((slot) => slot.available);
  const shiftable = await reqJson('/api/portal/bookings', {
    method: 'POST', cookie: custCookie,
    body: JSON.stringify({ stationId: 'stn_ps5_1', durationMinutes: 60, scheduledStartAt: firstSlot.startIso }),
  });
  assert.equal(shiftable.status, 201);
  const originalBooking = shiftable.json.booking;
  const portalShiftPath = `/api/portal/bookings/${originalBooking.id}/shift`;
  const adminShiftPath = `/api/bookings/${originalBooking.id}/shift`;
  assert.equal((await reqJson(portalShiftPath)).status, 401);
  assert.equal((await reqJson(adminShiftPath, { cookie: custCookie })).status, 401);
  const options = await reqJson(`${portalShiftPath}?date=${tomorrowKey}`, { cookie: custCookie });
  assert.equal(options.status, 200);
  const later = options.json.slots.filter((slot) => slot.available).at(-1);
  const shiftRequest = {
    startAt: later.startIso,
    stationId: originalBooking.station_id,
    expectedStationId: originalBooking.station_id,
    expectedStartAt: originalBooking.scheduled_start_at,
    expectedShiftCount: 0,
    reason: 'Verified manual rescheduling',
  };
  const shift = (path, cookie, value) => reqJson(path, {
    method: 'POST', cookie, body: JSON.stringify(value),
  });
  assert.equal((await shift(portalShiftPath, custCookie, { ...shiftRequest, reason: '' })).status, 400);
  const attempts = await Promise.all([
    shift(portalShiftPath, custCookie, shiftRequest),
    shift(adminShiftPath, staffCookie, shiftRequest),
  ]);
  assert.deepEqual(attempts.map((attempt) => attempt.status).sort(), [200, 409]);
  const shifted = attempts.find((attempt) => attempt.status === 200);
  assert.ok(shifted.json.shiftId);
  assert.equal((await shift(adminShiftPath, staffCookie, shiftRequest)).status, 409);
  const history = await reqJson(adminShiftPath, { cookie: staffCookie });
  assert.equal(history.json.history[0].id, shifted.json.shiftId);
  const updated = await reqJson('/api/portal/bookings', { cookie: custCookie });
  const updatedBooking = updated.json.bookings.find((item) => item.id === originalBooking.id);
  assert.equal(updatedBooking.booking_code, originalBooking.booking_code);
  assert.equal(updatedBooking.scheduled_start_at, later.startIso);
  assert.equal(updatedBooking.scheduled_end_at, later.endIso);
  assert.equal(updatedBooking.show_up_by, new Date(Date.parse(later.startIso) + policy.booking_grace_minutes * 60_000).toISOString());
  assert.equal((await savePolicy(originalPolicy)).status, 200);

  console.log('10) Verifying all admin & portal web routes render HTTP 200...');
  const webRoutes = [
    '/',
    '/login',
    '/sessions',
    '/customers',
    `/customers/${custId}`,
    '/loyalty',
    '/bookings',
    '/pricing',
    '/analytics',
    '/inventory',
    '/reports',
    '/book',
    '/book/login',
    '/book/reserve',
    '/book/bookings',
    '/book/rewards',
    '/book/profile',
  ];
  for (const r of webRoutes) {
    const res = await fetch(`${BASE_URL}${r}`);
    const html = await res.text();
    assert.equal(res.status, 200, `Route ${r} returned ${res.status}`);
    assert.ok(
      !html.includes('Application error: a server-side exception'),
      `Route ${r} threw server exception`
    );
  }

  console.log('✓ ALL E2E & EDGE-CASE VERIFICATION CHECKS PASSED!');
}

runTests().catch((err) => {
  console.error('✗ E2E Verification failed:', err);
  process.exit(1);
});
