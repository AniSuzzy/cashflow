
const express = require('express');
const path = require('path');
const fs = require('fs');
const bodyParser = require('body-parser');
const cookieParser = require('cookie-parser');
const { customAlphabet } = require('nanoid');
const nanoid = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8);

const app = express();
const PORT = process.env.PORT || 3000;

// ---------- Config ----------
const CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb6TpGr8V0tuGPUnmq2V';
const REF_CREDIT = 500;               // ₦500 per referred user
const PAYOUT_THRESHOLD = 20;          // 20 referrals -> ₦10,000

// ---------- Middlewares ----------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(cookieParser());

// ---------- Data Layer (JSON file) ----------
const DATA_FILE = path.join(__dirname, 'data', 'users.json');

function readDB() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    return { users: [] };
  }
}
function writeDB(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function findUserById(id) {
  const db = readDB();
  return db.users.find(u => u.id === id);
}

function upsertUser(user) {
  const db = readDB();
  const idx = db.users.findIndex(u => u.id === user.id);
  if (idx >= 0) db.users[idx] = user;
  else db.users.push(user);
  writeDB(db);
  return user;
}

function findUserByReferral(code) {
  const db = readDB();
  return db.users.find(u => u.referralCode === code);
}

// ---------- Helpers ----------
function nextFirstOfMonth(now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  let next = new Date(y, m, 1); // this month's 1st
  if (now <= next) {
    return next;
  }
  return new Date(y, m + 1, 1); // next month's 1st
}

function earningsFor(user) {
  return (user.referrals?.length || 0) * REF_CREDIT;
}

// Middleware: attach session user if cookie present
app.use((req, res, next) => {
  const uid = req.cookies.uid;
  if (uid) {
    const user = findUserById(uid);
    if (user) req.user = user;
  }
  next();
});

// ---------- Routes ----------

// Landing (with optional ?ref=CODE)
app.get('/', (req, res) => {
  const ref = req.query.ref;
  res.render('index', {
    user: req.user || null,
    ref,
    channelUrl: CHANNEL_URL,
    refCredit: REF_CREDIT,
    threshold: PAYOUT_THRESHOLD
  });
});

// Short referral route /r/CODE -> /?ref=CODE
app.get('/r/:code', (req, res) => {
  const code = req.params.code;
  res.redirect(`/?ref=${encodeURIComponent(code)}`);
});

// Sign up handler
app.post('/signup', (req, res) => {
  const { fullname, bankname, accountnumber, email, phone, ref } = req.body;

  // Basic validation
  if (!fullname || !bankname || !accountnumber) {
    return res.status(400).send('Missing required fields');
  }

  const id = nanoid();
  const user = {
    id,
    createdAt: new Date().toISOString(),
    fullname,
    bankname,
    accountnumber,
    email: email || '',
    phone: phone || '',
    referralCode: nanoid(),
    referrals: [],
    referredBy: null
  };

  // credit referrer if ref valid & not self
  if (ref) {
    const referrer = findUserByReferral(ref);
    if (referrer && referrer.id !== id) {
      // push only if not already present
      if (!referrer.referrals.includes(id)) {
        referrer.referrals.push(id);
        upsertUser(referrer);
        user.referredBy = referrer.id;
      }
    }
  }

  upsertUser(user);

  // set cookie and redirect to dashboard (which triggers the channel modal)
  res.cookie('uid', user.id, { httpOnly: false, maxAge: 31536000000 }); // 1y
  res.redirect('/dashboard?welcome=1');
});

// Dashboard
app.get('/dashboard', (req, res) => {
  if (!req.user) return res.redirect('/');
  const db = readDB();
  const user = db.users.find(u => u.id === req.user.id);
  const count = user.referrals.length;
  const earn = earningsFor(user);
  const nextPayout = nextFirstOfMonth();
  const canWithdraw = count >= PAYOUT_THRESHOLD;

  res.render('dashboard', {
    user,
    channelUrl: CHANNEL_URL,
    referralLink: `${req.protocol}://${req.get('host')}/r/${user.referralCode}`,
    referralsCount: count,
    earnings: earn,
    threshold: PAYOUT_THRESHOLD,
    credit: REF_CREDIT,
    nextPayoutISO: nextPayout.toISOString(),
    canWithdraw
  });
});

// API: get JSON (for debugging / admin-lite)
app.get('/api/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'not_logged_in' });
  res.json(req.user);
});

// Logout (clear cookie)
app.post('/logout', (req, res) => {
  res.clearCookie('uid');
  res.redirect('/');
});

app.listen(PORT, () => {
  console.log(`Cashflow running on http://localhost:${PORT}`);
});
