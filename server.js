// require('dotenv').config({ quiet: true });
try {
    require('dotenv').config({ quiet: true });
} catch (e) {
    console.log('dotenv not found, using environment variables');
}
const { db } = require('./db');
const { sendTestSMS } = require('./infobip');
const { sendEmail, verify } = require('./mailgun');
const multer = require('multer');

// sendTestSMS();
// sendEmail();

// following lists the events
// getMessageEvents('alokjoshiofaarmax@gmail.com');

const crypto = require('crypto');
// const nodemailer = require('nodemailer');
const express = require('express');
const sqlite = require('better-sqlite3');
const session = require('express-session')
const SQLiteStore = require('connect-sqlite3')(session);
const bcrypt = require('bcrypt');
// Email transporter configuration
// const transporter = nodemailer.createTransport({
//     host: process.env.EMAIL_HOST,
//     port: process.env.EMAIL_PORT,
//     secure: false,
//     auth: {
//         user: process.env.EMAIL_USER,
//         pass: process.env.EMAIL_PASSWORD
//     }
// });


const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;

const { avtarUpload, emailReplyUpload,
    celebrationMultiUpload, blogMultiUpload } = require('./helper');

const { userExists, login, changePassword, isAdmin, users,
    passwordMatches, getMailingListAddresses, getMailingLists,
    deleteMailingList, createMailingList, existsMailingList,
    updateMailingList, getMailingListRecipients, getMailingListEmails, isPlayer,
    saveGuestInquiry, getNonMailingListRecipients,
    addRecipientToMailingList, formatDateToYYYYMMDD,
    getPOTMWords, getEmails } = require('./credentials')



// 1. Initialize the SQLite database
// connects to the existing SQLite database
// const db = new sqlite('mydb.sqlite', { verbose: console.log });
// const db = new sqlite('mydb.sqlite');

// Optional: Enable WAL mode for better performance
// db.pragma('journal_mode = WAL');

function quoteIdent(identifier) {
    return `"${String(identifier).replace(/"/g, '""')}"`;
}

function normalizeEmail(email) {
    if (typeof email !== 'string') {
        return '';
    }
    return email.trim().toLowerCase();
}

function normalizeEmailList(emails) {
    if (!Array.isArray(emails)) {
        return [];
    }
    return emails
        .map((email) => normalizeEmail(email))
        .filter((email) => email.length > 0);
}

function classifyRequestActor(req) {
    const headers = req.headers || {};
    const userAgent = String(headers['user-agent'] || '').toLowerCase();
    const hasBrowserUa = /mozilla|chrome|safari|firefox|edg|opera/.test(userAgent);
    const hasKnownBotUa = /bot|spider|crawler|scrapy|curl|wget|python-requests|go-http-client|java|libwww-perl/.test(userAgent);
    const hasSecFetchHeaders = Boolean(headers['sec-fetch-site'] || headers['sec-fetch-mode'] || headers['sec-fetch-user']);
    const hasAcceptLanguage = Boolean(headers['accept-language']);
    const hasSessionUser = Boolean(req.session && (req.session.userid || req.session.username));

    if (hasKnownBotUa) {
        return 'likely_bot';
    }

    if (hasSessionUser && hasBrowserUa && (hasSecFetchHeaders || hasAcceptLanguage)) {
        return 'likely_user';
    }

    if (!hasBrowserUa && !hasAcceptLanguage && !hasSecFetchHeaders) {
        return 'likely_bot';
    }

    return 'unknown';
}

function normalizeSessionsSchema() {
    const tableExists = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get('sessions');

    if (!tableExists) {
        db.exec('CREATE TABLE IF NOT EXISTS sessions (sid PRIMARY KEY, expired, sess)');
        return;
    }

    const columns = db.prepare('PRAGMA table_info(sessions)').all();
    const names = new Set(columns.map((c) => c.name));



    if (!names.has('sess')) {
        const sourceSessionColumn = columns.find((column) => ['data', 'session', 'sess'].includes(column.name.replace(/["'`\[\]]/g, '').toLowerCase()));
        db.exec('ALTER TABLE sessions ADD COLUMN sess');
        if (sourceSessionColumn) {
            // Fix: Just copy from source column, don't use COALESCE with the new column
            db.exec(`UPDATE sessions SET sess = ${quoteIdent(sourceSessionColumn.name)}`);
        }
    }

}

normalizeSessionsSchema();

// Close the better-sqlite3 connection to avoid conflicts
// db.close();

// 2. Configure session middleware
app.use(session({
    store: new SQLiteStore({
        // client: db,
        db: 'mydb.sqlite',
        dir: './',
        table: 'sessions',
        expired: {
            clear: false, // Automatically clear expired sessions
            intervalMs: 900000000 // Interval in milliseconds (e.g., 10 days) for the cleanup check
        }
    }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production', // Use true if serving over HTTPS
        maxAge: 1000 * 60 * 60 * 24, // Cookie expiration in milliseconds (e.g., 1 day)
        sameSite: 'lax' // Recommended to mitigate CSRF
    }
}));

app.use((req, res, next) => {
    req.requestMeta = {
        actorType: classifyRequestActor(req),
        userAgent: req.headers['user-agent'] || '',
        ip: req.ip,
        method: req.method,
        url: req.originalUrl,
        referer: req.headers.referer || '',
        origin: req.headers.origin || '',
        contentType: req.headers['content-type'] || '',
        contentEncoding: req.headers['content-encoding'] || '',
        secFetchSite: req.headers['sec-fetch-site'] || '',
        secFetchMode: req.headers['sec-fetch-mode'] || '',
        acceptLanguage: req.headers['accept-language'] || ''
    };
    next();
});

//added this error handling middleware to get more info on errors(suggested by GPT-5.1-Codex)
app.use((err, req, res, next) => {
    const traceId = crypto.randomUUID();
    // console.error('DB route failed', { traceId, route: req.method + ' ' + req.originalUrl, stack: err.stack });
    // res.status(500).json({ error: 'Internal Server Error', traceId });
    console.error('DB route failed', {
        traceId,
        route: `${req.method} ${req.originalUrl}`,
        params: req.params,
        query: req.query,
        body: req.body,
        actorType: req.requestMeta ? req.requestMeta.actorType : 'unknown',
        requestMeta: req.requestMeta || {},
        stack: err.stack,
    });
    res.status(500).json({ error: 'Internal Server Error', traceId });
});

// Serve uploaded files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Parse JSON and URL-encoded request bodies so req.body is populated
// increase limits to allow larger multipart/form-data handling if necessary
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use((req, res, next) => {
    if (typeof req.body === 'undefined') {
        req.body = {};
    }
    next();
});

// Handle malformed/compressed request-body errors from express body parsers.
app.use((err, req, res, next) => {
    const isBodyParseError = err && (
        err.type === 'entity.parse.failed' ||
        err.type === 'encoding.unsupported' ||
        err.message === 'Decompression failed' ||
        (typeof err.message === 'string' && err.message.includes('Decompression failed')) ||
        (typeof err.message === 'string' && err.message.includes('Unexpected token'))
    );

    if (!isBodyParseError) {
        return next(err);
    }

    const traceId = crypto.randomUUID();
    console.error('Invalid request body', {
        traceId,
        route: `${req.method} ${req.originalUrl}`,
        actorType: req.requestMeta ? req.requestMeta.actorType : 'unknown',
        requestMeta: req.requestMeta || {},
        errorType: err.type || '',
        errorMessage: err.message || '',
    });

    return res.status(400).json({
        success: false,
        message: 'Invalid request body',
        traceId
    });
});

//when I added this, the post(/celebration/images) started working!!
//otherwise I was getting 404 Not Found in the front-end!!
// app.use((req, res, next) => {
//   console.log('REQ', req.method, req.originalUrl);
//   next();
// });

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'landing.html'));
});

// Members route
app.get('/members', (req, res) => {
    try {
        req.session.insecurelogin = req.session.insecurelogin || false;
        req.session.securelogin = req.session.securelogin || false;
        req.session.username = req.session.username || '';
        req.session.userid = req.session.userid || 0;
        req.session.isAdmin = req.session.isAdmin || false;
        req.session.casuallogin = req.session.casuallogin || false;
        res.sendFile(path.join(__dirname, 'public', 'members.html'));
    } catch (err) {
        console.error('Error in members route:', err);
        res.status(500).send('Server error');
    }
});

// Blogs route
app.get('/blogs', (req, res) => {
    try {
        req.session.insecurelogin = req.session.insecurelogin || false;
        req.session.securelogin = req.session.securelogin || false;
        req.session.username = req.session.username || '';
        req.session.userid = req.session.userid || 0;
        req.session.isAdmin = req.session.isAdmin || false;
        req.session.casuallogin = req.session.casuallogin || false;
        res.sendFile(path.join(__dirname, 'public', 'blog.html'));
    } catch (err) {
        console.error('Error in blog route:', err);
        res.status(500).send('Server error');
    }
});

app.get('/bloglist/:playerid', (req, res) => {
    try {
        const playerid = req.params.playerid;
        const stmt = db.prepare(`select b.id,p.id as playerid, b.createddate,b.title,concat(p.first,' ',p.last) as author from player as p inner join blogs as b on p.id = b.playerid where p.id = ? order by b.createddate desc;`);
        const blogs = stmt.all(playerid);
        res.json({ success: true, blogs });
    } catch (err) {
        console.error('Error in /blogslist:', err);
        res.status(500).send(`Server error: ${err.message}`);
    }
});

// admins route
app.get('/admins', (req, res) => {
    try {
        req.session.insecurelogin = req.session.insecurelogin || false;
        req.session.securelogin = req.session.securelogin || false;
        req.session.username = req.session.username || '';
        req.session.userid = req.session.userid || 0;
        req.session.isAdmin = req.session.isAdmin || false;
        req.session.casuallogin = req.session.casuallogin || false;
        console.log(`file being sent for admins route with session data:` + path.join(__dirname, 'public', 'admins.html'))
        res.sendFile(path.join(__dirname, 'public', 'admins.html'));
    } catch (err) {
        console.error('Error in admins route:', err);
        res.status(500).send('Server error');
    }
});

// Guests route
app.get('/guests', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'guests.html'));
});

// moved this here so that app.get('/') can initialize session variables first
app.use(express.static(path.join(__dirname, 'public')));

app.put('/checkemailandphone', async (req, res) => {
    const { email: requestEmail, phone: requestPhone } = req.body || {};
    const normalizedEmail = normalizeEmail(requestEmail);
    if (!normalizedEmail || typeof requestPhone !== 'string') {
        return res.status(400).json({ valid: false, message: 'Email and phone are required' });
    }

    const player = await isPlayer(normalizedEmail, requestPhone)
    const valid = player.exists
    const id = player.id
    const email = player.email
    const fullname = player.fullname
    console.log('isPlayer response:', player);
    req.session.casuallogin = valid
    req.session.securelogin = false
    req.session.userid = id
    req.session.isAdmin = false
    req.session.username = email
    req.session.email = email
    req.session.fullname = fullname
    res.json({
        valid, id, email, fullname,
        message: valid ? 'Member of the club but you can only view the data.' : 'Not a member of the club. Sorry no access.'
    },
    )
})

app.post('/start-email-verification', async (req, res) => {
    const requestEmail = req.body?.email;
    const rawPhone = req.body?.phone;
    const email = normalizeEmail(requestEmail);
    const phone = typeof rawPhone === 'string' ? rawPhone.replaceAll('-', '').trim() : '';
    if (!email) {
        return res.status(400).json({ success: false, message: 'Email is required' });
    }
    if (!phone) {
        return res.status(400).json({ success: false, message: 'Phone number is required' });
    }

    try {
        const userStmt = db.prepare('SELECT id, phone, password FROM player WHERE email = ?');
        const userRow = userStmt.get(email);
        if (!userRow) {
            return res.status(400).json({ success: false, message: 'User does not exist' });
        }
        if (userRow.password) {
            return res.status(400).json({ success: false, message: 'Email verification is only required for first-time password setup' });
        }
        const storedPhone = userRow.phone ? userRow.phone.replaceAll('-', '').trim() : '';
        if (!storedPhone || storedPhone !== phone) {
            return res.status(400).json({ success: false, message: 'Phone number does not match our records' });
        }

        const code = String(Math.floor(100000 + Math.random() * 900000));
        const codeHash = crypto.createHash('sha256').update(code).digest('hex');
        const expiresAt = Date.now() + (10 * 60 * 1000); // 10 minutes

        req.session.pendingEmailVerification = {
            email,
            codeHash,
            expiresAt,
            attempts: 0,
            purpose: 'first-password-setup'
        };

        sendEmail({
            addresses: [email],
            subject: 'Email verification code',
            text: `Your verification code is ${code}. It expires in 10 minutes.`,
            html: `<p>Your verification code is <strong>${code}</strong>.</p><p>This code expires in 10 minutes.</p>`
        });

        res.json({ success: true, message: 'Verification code sent. Please check your email.' });
    } catch (err) {
        console.error('Error starting email verification:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/verify-email-verification', async (req, res) => {
    const requestEmail = req.body?.email;
    const rawCode = req.body?.code;
    const email = normalizeEmail(requestEmail);
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';

    if (!email || !code) {
        return res.status(400).json({ success: false, message: 'Email and code are required' });
    }

    const pending = req.session.pendingEmailVerification;
    if (!pending || pending.email !== email || pending.purpose !== 'first-password-setup') {
        return res.status(400).json({ success: false, message: 'No verification request found for this email' });
    }
    if (pending.expiresAt < Date.now()) {
        req.session.pendingEmailVerification = null;
        return res.status(400).json({ success: false, message: 'Verification code has expired' });
    }
    if (pending.attempts >= 5) {
        req.session.pendingEmailVerification = null;
        return res.status(429).json({ success: false, message: 'Too many verification attempts. Request a new code.' });
    }

    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    if (codeHash !== pending.codeHash) {
        pending.attempts += 1;
        return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }

    req.session.pendingEmailVerification = null;
    req.session.emailVerifiedForPasswordSetup = {
        email,
        verifiedAt: Date.now(),
        purpose: 'first-password-setup'
    };

    res.json({ success: true, message: 'Email verified successfully' });
});

app.post('/logout', async (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('Error destroying session:', err);
            return res.status(500).json({ success: false, message: 'Logout failed' });
        }
        res.json({ success: true, message: 'Logged out successfully' });
    });
})

app.post('/login', async (req, res) => {
    const { email, password } = req.body || {};
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || typeof password !== 'string' || !password) {
        return res.status(400).json({ valid: false, message: 'Email and password are required' });
    }

    const result = await login(normalizedEmail, password);
    if (!result.valid) {
        return res.json({ valid: false, message: result.message });
    }
    const userId = result.id;
    const admin = isAdmin(userId)
    req.session.securelogin = result.securelogin
    req.session.insecurelogin = !result.securelogin
    req.session.casuallogin = false
    req.session.username = normalizedEmail
    req.session.userid = userId
    req.session.isAdmin = admin
    req.session.fullname = result.fullname
    res.json({ userId, casuallogin: result.casuallogin, fullname: result.fullname, securelogin: result.securelogin, insecurelogin: !result.securelogin, isAdmin: admin, valid: true, message: result.message });
});

app.post('/addnewplayer', async (req, res) => {
    const data = req.body || {};
    if (typeof data.first !== 'string' || typeof data.last !== 'string' || typeof data.email !== 'string' || typeof data.phone !== 'string') {
        return res.status(400).json({ success: false, message: 'First name, last name, email, and phone are required' });
    }
    const normalizedEmail = normalizeEmail(data.email);
    if (!normalizedEmail) {
        return res.status(400).json({ success: false, message: 'Email is required' });
    }
    const alreadyExists = await playerExists(data.first.trim(), data.last.trim());
    if (alreadyExists) {
        return res.status(400).json({ success: false, message: 'Player with the same first and last name already exists' });
    }
    const emailAlreadyExists = await emailExists(normalizedEmail);
    if (emailAlreadyExists) {
        return res.status(400).json({ success: false, message: 'Player with the same email already exists' });
    }
    try {
        const username = data.first.trim().toLowerCase() + data.last.trim().toLowerCase().charAt(0);
        const stmt = db.prepare('INSERT INTO player (first,last,email,phone,username) VALUES (?, ?, ?, ?, ?);');
        const result = stmt.run(data.first.trim(), data.last.trim(), normalizedEmail, data.phone.trim(), username)
        if (!result || result.changes === 0) {
            return res.status(500).json({ success: false, message: 'Failed to add new player' });
        }
        // const id = result.lastInsertRowid
        // const defaultPassword = data.first.trim().toLowerCase() + id.toString()
        // now create a password to store in the database
        // const saltRounds = 10;
        // const hashedPassword = bcrypt.hashSync(defaultPassword, saltRounds);
        // const updateStmt = db.prepare('UPDATE player SET username = ?, password = ? WHERE id = ?');
        // updateStmt.run(username, hashedPassword, id);
        res.json({
            success: true, message: `User added successfully. Please inform the user that they should use riversidebridgeclub.com site. If necessary please provide them basic information about accessing the site.`
        });
    } catch (err) {
        console.error('Error adding new user:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/changepassword', async (req, res) => {
    const { email, oldPassword, newPassword } = req.body || {};
    const requestEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const requesterIp = req.ip || req.socket?.remoteAddress || 'unknown';
    console.log(`[changepassword] Request received for email=${requestEmail || '<missing>'} from ip=${requesterIp}`);

    if (!requestEmail || typeof oldPassword !== 'string' || typeof newPassword !== 'string') {
        console.warn(`[changepassword] Invalid request payload for email=${requestEmail || '<missing>'}`);
        return res.status(400).json({ success: false, message: 'Invalid request payload' });
    }
    //does user exist
    const userExistsFlag = await userExists(requestEmail);
    if (!userExistsFlag) {
        console.warn(`[changepassword] User does not exist for email=${requestEmail}`);
        return res.status(400).json({ success: false, message: 'User does not exist' });
    }
    // get phone and password from the database to check if there an old password in the database?
    const userStmt = db.prepare('SELECT id, phone, password FROM player WHERE email = ?');
    const userRow = userStmt.get(requestEmail);
    if (!userRow) {
        console.warn(`[changepassword] Missing player row after userExists check for email=${requestEmail}`);
        return res.status(400).json({ success: false, message: 'User does not exist' });
    }
    if (!userRow.password && !userRow.phone) {
        // if both password and phone are not found, return an error
        console.warn(`[changepassword] No password or phone on file for email=${requestEmail}`);
        return res.status(400).json({ success: false, message: 'Phone number not found in the database' });
    }
    let proceed = false;
    let userId = userRow.id;
    if (!userRow.password) {
        const providedPhone = typeof oldPassword === 'string' ? oldPassword.replaceAll('-', '').trim() : '';
        const storedPhone = userRow.phone ? userRow.phone.replaceAll('-', '').trim() : '';
        const phoneMatches = storedPhone && providedPhone === storedPhone;
        if (!phoneMatches) {
            console.warn(`[changepassword] Phone fallback verification failed for email=${requestEmail}`);
            return res.status(400).json({ success: false, message: 'The phone number is incorrect' });
        }
        const verification = req.session.emailVerifiedForPasswordSetup;
        const verificationExpired = !verification || verification.email !== requestEmail || verification.purpose !== 'first-password-setup' || (Date.now() - verification.verifiedAt) > (10 * 60 * 1000);
        if (verificationExpired) {
            return res.status(403).json({
                success: false,
                code: 'EMAIL_VERIFICATION_REQUIRED_FIRST_TIME',
                message: 'Email verification is required before creating a strong password'
            });
        }
        proceed = true;
    } else {
        const match = await passwordMatches(requestEmail, oldPassword);
        proceed = match.valid;
        if (proceed) {
            userId = match.id;
        } else {
            console.warn(`[changepassword] Old password verification failed for email=${requestEmail}`);
        }
    }
    if (!proceed) {
        return res.status(400).json({ success: false, message: 'Old password does not match or phone number is incorrect' });
    }
    const success = await changePassword(requestEmail, newPassword);
    if (success) {
        req.session.securelogin = true;
        req.session.insecurelogin = false;
        req.session.casuallogin = false;
        req.session.username = requestEmail;
        req.session.userid = userId;
        req.session.isAdmin = isAdmin(userId);
        req.session.emailVerifiedForPasswordSetup = null;
        console.log(`[changepassword] Password updated successfully for email=${requestEmail}, userId=${userId}`);
        res.json({ success: true, message: 'Password created or changed successfully' });
    } else {
        console.error(`[changepassword] Failed to update password in storage for email=${requestEmail}`);
        res.status(500).json({ success: false, message: 'Failed to create orchange password' });
    }
});



app.get('/users', async (req, res) => {
    const allusers = users();
    res.json({ users: allusers });
});

app.post('/isadmin', async (req, res) => {
    const { userId } = req.body || {};
    if (typeof userId === 'undefined' || userId === null) {
        return res.status(400).json({ isAdmin: false, message: 'userId is required' });
    }
    const isAdminFlag = isAdmin(userId);
    res.json({ isAdmin: isAdminFlag });
});


app.get('/directorsdata', (req, res) => {
    try {
        const stmt = db.prepare('SELECT image_path as savedImagePath, first, last, phone, email FROM player where director=1 order by last;');
        const result = stmt.all();
        res.json(result);
    } catch (err) {
        console.error('Error fetching director data:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/officersdata', (req, res) => {
    try {
        const stmt = db.prepare(`SELECT image_path as savedImagePath, first, last, phone, email, position FROM player where position is not null order by last;`);
        const result = stmt.all();
        res.json(result);
    } catch (err) {
        console.error('Error fetching officer data:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/playerdata', (req, res) => {
    const allowedSortBy = {
    id: 'id',
    first: 'first',
    last: 'last',
    email: 'email',
    phone: 'phone'
  };
    try {
        const sortColumn = allowedSortBy[req.query.sortcolumn] || 'first';
        const sortOrder = String(req.query.sortorder).toLowerCase() === 'desc' ? 'desc' : 'asc';
        const stmt = db.prepare(
            `SELECT id,image_path,first,last,email,phone,
            Concat(
            CASE When dob_month=1 Then 'Jan'
            When dob_month=2 Then 'Feb'
            When dob_month=3 Then 'Mar'
            When dob_month=4 Then 'Apr'
            When dob_month=5 Then 'May'
            When dob_month=6 Then 'Jun'
            When dob_month=7 Then 'Jul'
            When dob_month=8 Then 'Aug'
            When dob_month=9 Then 'Sep'
            When dob_month=10 Then 'Oct'
            When dob_month=11 Then 'Nov'
            When dob_month=12 Then 'Dec'
            Else '' End, ' ', Case when dob_date is null or dob_date = '0' then '' else dob_date end) AS dob,
            Case concat(ice_relation, ice_phone) when '' then '' else Concat(ice_relation,'(', ice_phone, ')') end AS ice
            FROM player order by ${sortColumn} ${sortOrder};`
        );
        //order by last
        const result = stmt.all();
        res.json(result);
    } catch (err) {
        console.error('Error fetching player data:', { sql: stmt.source, stack: err.stack });
        res.status(500).json({ error: 'Internal server error' });
    }
});
app.get('/playerdata/:id', (req, res) => {
    const playerId = req.params.id;
    try {
        const stmt = db.prepare('SELECT * FROM player where id = ?;');
        const result = stmt.get(playerId);
        res.json(result);
    } catch (err) {
        console.error('Error fetching player data:', { sql: stmt.source, params: { playerId }, stack: err.stack });
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/attendance/:day', async (req, res) => {
    const day = req.params.day;
    const stmt = db.prepare(`SELECT image_path as savedImagePath, first, last, phone, email FROM player where ${day} order by first;`);
    try {
        const result = stmt.all();
        res.json(result);
    } catch (err) {
        console.error('Error fetching attendance data:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Accept multipart/form-data with optional file field 'playerImage' for updates
app.put('/playerdata/:id', (req, res) => {
    avtarUpload.single('playerImage')(req, res, async (uploadErr) => {
        if (uploadErr) {
            if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
                return res.status(413).json({
                    success: false,
                    message: 'Uploaded image is too large. Please upload an image smaller than 10 MB.'
                });
            }

            console.error('Error uploading player image:', uploadErr);
            return res.status(400).json({
                success: false,
                message: uploadErr.message || 'Invalid player image upload request.'
            });
        }

        const playerId = req.params.id;
        const data = req.body || {};
        const normalizedEmail = typeof data.email === 'string' ? normalizeEmail(data.email) : data.email;
        console.log('Updating player:', playerId, { body: data, file: req.file?.key });
        try {
            const currentPlayer = db.prepare('SELECT image_path FROM player WHERE id = ?').get(playerId);
            if (!currentPlayer) {
                return res.status(404).json({ error: 'Player not found' });
            }

            const uploadedImagePath = req.file && typeof req.file.key === 'string'
                ? req.file.key
                : null;
            const imagePathToSave = uploadedImagePath || currentPlayer.image_path || null;

            const stmt = db.prepare(`UPDATE player SET first=?, last=?, email=?, phone=?, dob_month=?, dob_date=?, 
                                 acblNumber=?, ice_phone=?, ice_relation=?, m1=?, t1=?, f1=?,   
                                 image_path=?, director=?, position=? WHERE id = ?;`);

            const result = stmt.run(data.first,
                data.last,
            normalizedEmail,
                data.phone,
                data.dob_month == '' || data.dob_month === null ? 0 : data.dob_month,
                data.dob_date == '' || data.dob_date === null ? 0 : data.dob_date,
                data.acblNumber,
                data.ice_phone,
                data.ice_relation,
                (data.m1 === true || data.m1 === 'true' || data.m1 === 'on') ? 1 : 0,
                (data.t1 === true || data.t1 === 'true' || data.t1 === 'on') ? 1 : 0,
                (data.f1 === true || data.f1 === 'true' || data.f1 === 'on') ? 1 : 0,
                // (data.ug === true || data.ug === 'true' || data.ug === 'on') ? 1 : 0,
                imagePathToSave,
                (data.isDirector === true || data.isDirector === 'true' || data.isDirector === 'on') ? 1 : 0,
                (!data.officerPosition || data.officerPosition === 'None') ? null : data.officerPosition,
                playerId);

            return res.json(result);
        } catch (err) {
            console.error('Error updating player:', err);
            return res.status(500).json({ error: 'Internal server error' });
        }
    });
});

app.delete('/playerdata/:id', async (req, res) => {
    if (!req.session.isAdmin) {
        return res.status(403).json({ error: 'Forbidden. Admin access required to delete player.' });
    }
    const playerId = req.params.id;
    try {
        // let the database handle cascading deletes if foreign key constraints are set
        // db.prepare('DELETE FROM mailinglistdetails WHERE playerid = ?;').run(playerId);
        const result = db.prepare('DELETE FROM player WHERE id = ? RETURNING *;').run(playerId);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Player not found' });
        }
        res.json({ message: 'Player deleted successfully' });
    } catch (err) {
        console.error('Error deleting player:', err);
        res.status(500).json({ error: 'Could not delete player. Internal server error.' });
    }
});

app.delete(`/mailinglist/:mailingListDetailsId/removerecipient`, async (req, res) => {
    const mailingListDetailsId = req.params.mailingListDetailsId;
    try {
        const result = db.prepare('DELETE FROM mailinglistdetails WHERE id = ?;').run(mailingListDetailsId);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Recipient not found' });
        }
        res.json({ success: true, message: 'Recipient removed successfully' });
    } catch (err) {
        console.error('Error removing recipient:', err);
        res.status(500).json({ error: 'Could not remove recipient. Internal server error.' });
    }
});

app.get('/get-session-id', (req, res) => {
    // Check if a session exists
    if (req.session) {
        // Access the session ID
        const sessionId = req.sessionID;
        const securelogin = req.session.securelogin;
        const insecurelogin = req.session.insecurelogin;
        const username = req.session.username;
        const userid = req.session.userid;
        const isAdmin = req.session.isAdmin;
        const casuallogin = req.session.casuallogin;
        const fullname = req.session.fullname;
        // console.log('Session ID:', sessionId, securelogin, insecurelogin, username, userid, isAdmin, casuallogin, fullname);
        res.json({ sessionId, securelogin, insecurelogin, username, userid, isAdmin, casuallogin, fullname });
    } else {
        console.log('No session found');
        res.json({ message: 'No session found' });
    }
});

// Request password reset
app.post('/forgot-password', async (req, res) => {
    const { email } = req.body || {};
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
        return res.status(400).json({ success: false, message: 'Email is required' });
    }

    try {
        // Find user by email
        const stmt = db.prepare('SELECT id, first, last, username FROM player WHERE email = ?');
        const user = stmt.get(normalizedEmail);

        if (!user) {
            // Don't reveal if email exists
            return res.json({ success: true, message: 'If that email exists, a reset link has been sent.' });
        }

        // Generate reset token
        const resetToken = crypto.randomBytes(32).toString('hex');
        const resetTokenExpires = Date.now() + 3600000; // 1 hour from now

        // Store token in database
        const updateStmt = db.prepare('UPDATE player SET reset_token = ?, reset_token_expires = ? WHERE id = ?');
        updateStmt.run(resetToken, resetTokenExpires, user.id);

        // Create reset URL
        // const resetUrl = `http://localhost:${PORT}/reset-password?token=${resetToken}`;
        const resetUrl = `http://riversidebridgeclub.com/members?token=${resetToken}`;

        // Send email
        // await transporter.sendMail({
        //     from: process.env.EMAIL_USER,
        //     to: email,
        //     subject: 'Password Reset Request',
        //     html: `
        //         <h2>Password Reset Request</h2>
        //         <p>Hello ${user.first},</p>
        //         <p>You requested a password reset. Click the link below to reset your password:</p>
        //         <a href="${resetUrl}">Reset Password</a>
        //         <p>This link will expire in 1 hour.</p>
        //         <p>If you didn't request this, please ignore this email.</p>
        //     `
        // });

        sendEmail(
            {
                addresses: [normalizedEmail],
                subject: 'Password Reset Request',
                text: '',
                html: `<h2>Password Reset Request</h2>
                <p>Hello ${user.first} ${user.last},</p>
                <p>You requested a password reset. Click the link below to reset your password:</p>
                <a href="${resetUrl}">Reset Password</a>
                <p>This link will expire in 1 hour.</p>
                <p>If you didn't request this, please ignore this email.</p>
            ` });

        res.json({ success: true, message: 'If that email exists, a reset link has been sent.' });
    } catch (err) {
        console.error('Error in forgot password:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

// Verify reset token. This route is not being used right now but can be useful.
app.get('/verify-reset-token/:token', async (req, res) => {
    const { token } = req.params;

    try {
        const stmt = db.prepare('SELECT id, username, reset_token_expires FROM player WHERE reset_token = ?');
        const user = stmt.get(token);

        if (!user || user.reset_token_expires < Date.now()) {
            return res.json({ valid: false, message: 'Invalid or expired reset token' });
        }

        res.json({ valid: true, username: user.username });
    } catch (err) {
        console.error('Error verifying reset token:', err);
        res.status(500).json({ valid: false, message: 'Internal server error' });
    }
});

// Reset password with token
app.post('/reset-password', async (req, res) => {
    const { token, newPassword } = req.body || {};
    if (typeof token !== 'string' || !token.trim() || typeof newPassword !== 'string' || !newPassword) {
        return res.status(400).json({ success: false, message: 'Token and new password are required' });
    }

    try {
        const stmt = db.prepare('SELECT id, username, reset_token_expires FROM player WHERE reset_token = ?');
        const user = stmt.get(token);

        if (!user || user.reset_token_expires < Date.now()) {
            return res.status(400).json({ success: false, message: 'Invalid or expired reset token' });
        }

        // Hash new password
        const saltRounds = 10;
        const hashedPassword = bcrypt.hashSync(newPassword, saltRounds);

        // Update password and clear reset token
        const updateStmt = db.prepare('UPDATE player SET password = ?, reset_token = NULL, reset_token_expires = NULL WHERE id = ?');
        updateStmt.run(hashedPassword, user.id);
        console.error('Password reset successfully');

        res.json({ success: true, message: 'Password reset successfully' });
    } catch (err) {
        console.error('Error resetting password:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/guest-inquiry', async (req, res) => {
    const { firstName, lastName, email, phone, acbl, visitDate, message } = req.body || {};
    const normalizedEmail = normalizeEmail(email);
    if (
        typeof firstName !== 'string' || !firstName.trim() ||
        typeof lastName !== 'string' || !lastName.trim() ||
        !normalizedEmail ||
        typeof phone !== 'string' || !phone.trim() ||
        typeof visitDate !== 'string' || !visitDate.trim()
    ) {
        return res.status(400).json({ success: false, message: 'First name, last name, email, phone, and visit date are required' });
    }
    try {
        //save the guest inquiry to the database and send an email to the board members with the details of the inquiry
        saveGuestInquiry(firstName, lastName, normalizedEmail, phone, acbl, visitDate, message);
        const mailingList = getMailingListAddresses('boardmembers');
        if (mailingList.length === 0) {
            console.warn('No email addresses found for boardmembers mailing list. Guest inquiry email will not be sent.');
            
            if (!process.env.ADMIN_IDS || process.env.ADMIN_IDS.length === 0) {
                console.warn('No admin email addresses found. Guest inquiry email will not be sent.');
                res.json({ success: true, message: 'Inquiry received. We will contact you soon. However, no board members are currently set to receive email notifications.' });
                return;
            }

            const adminIds = process.env.ADMIN_IDS?JSON.parse(process.env.ADMIN_IDS):[];
            let adminEmails = '' 
            adminIds.forEach((adminId) => {
                const stmt = db.prepare('SELECT email FROM player WHERE id = ?');
                const result = stmt.get(adminId);
                adminEmails += result.email;
                if (adminIds.indexOf(adminId) < adminIds.length - 1) {
                    adminEmails += ',';
                }
            });
            sendEmail(
                {
                    addresses: adminEmails,
                    subject: 'New Guest Inquiry',
                    text: `Our web site has received a new guest inquiry from
                    \nFirst Name:${firstName} Last Name: ${lastName} 
                    \nPhone:${phone} Email:(${normalizedEmail}) 
                    \nExpressing interest in visiting club on:${visitDate}.
                    \n\nMessage: ${message}
                    \n\nPresident will reach out to the guest or assign someone to reach out to the guest.
                    \n\nThis email was sent automatically from the website to all board members.
                    \n\n\n
                    This email is normally sent to the board members but since no board members are configured to receive emails, it is being sent to all admins.
                    Please note that a mailinglist named boardmembers should be created for this purpose.`

                });
            res.json({ success: true, message: 'Inquiry received. We will contact you soon.' });
        } else {
            sendEmail(
                {
                    addresses: mailingList,
                    subject: 'New Guest Inquiry',
                    text: `Our web site has received a new guest inquiry from
                    \nFirst Name:${firstName} Last Name: ${lastName}
                    \nPhone:${phone} Email:(${normalizedEmail})
                    \nExpressing interest in visiting club on:${visitDate}.
                    \n\nMessage: ${message} 
                    \n\nPresident will reach out to the guest or assign someone to reach out to the guest.
                    \n\nThis email was sent automatically from the website to all board members.`
                }); 
            res.json({ success: true, message: 'Inquiry received. We will contact you soon.' });
        }
    } catch (err) {
        console.error('Error handling guest inquiry:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/mailinglists', async (req, res) => {
    try {
        const mailingLists = getMailingLists();
        res.json({ success: true, mailingLists });
    } catch (err) {
        console.error('Error fetching mailing lists:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/mailinglist/:listname', async (req, res) => {
    const listName = req.params.listname;
    try {
        const emails = getMailingListAddresses(listName);
        res.json({ success: true, emails });
    } catch (err) {
        console.error('Error fetching mailing list:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.delete('/mailinglist/:listid', async (req, res) => {
    const listId = req.params.listid;
    try {
        deleteMailingList(listId);
        res.json({ success: true, message: 'Mailing list deleted successfully' });
    } catch (err) {
        console.error('Error deleting mailing list:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/mailinglists', async (req, res) => {
    const { name, description } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ success: false, message: 'Mailing list name is required' });
    }
    try {
        if (existsMailingList(name)) {
            res.status(400).json({ success: false, message: 'Mailing list already exists' });
            return;
        }
        createMailingList(name, description);
        res.json({ success: true, message: 'Mailing list created successfully' });
    } catch (err) {
        console.error('Error creating mailing list:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.put('/mailinglists', async (req, res) => {
    const { id, name, description } = req.body || {};
    if (typeof id === 'undefined' || id === null || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ success: false, message: 'Mailing list id and name are required' });
    }
    try {
        if (existsMailingList(name)) {
            res.status(400).json({ success: false, message: 'Mailing list already exists' });
            return;
        }
        updateMailingList(id, name, description);
        res.json({ success: true, message: 'Mailing list updated successfully' });
    } catch (err) {
        console.error('Error updating mailing list:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get(`/mailinglist/:mailinglistid/recipients`, async (req, res) => {
    const mailingListId = req.params.mailinglistid;
    try {
        const result = getMailingListRecipients(mailingListId);
        res.json({ success: result.success, recipients: result.recipients, message: result.message });
    } catch (err) {
        console.error('Error fetching mailing list recipients:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get(`/nonemailrecipients/:mailinglistid`, async (req, res) => {
    const mailingListId = req.params.mailinglistid;
    try {
        const result = getNonMailingListRecipients(mailingListId);
        res.json({ success: result.success, recipients: result.recipients, message: result.message });
    } catch (err) {
        console.error('Error fetching non-mailing list recipients:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/mailinglist/:mailinglistid/addrecipient', async (req, res) => {
    const mailingListId = req.params.mailinglistid;
    const { memberid } = req.body || {};
    if (typeof memberid === 'undefined' || memberid === null) {
        return res.status(400).json({ success: false, message: 'memberid is required' });
    }
    try {
        addRecipientToMailingList(mailingListId, memberid);
        res.json({ success: true, message: 'Recipients added successfully' });
    } catch (err) {
        console.error('Error adding recipients to mailing list:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});
// app.post('/sendemail', async (req, res) => {
//     const { mailinglistId, memberid, subject, text } = req.body;
//     const recipients = mailinglistId ? getMailingListRecipients(mailinglistId).recipients : [];
//     const recipientEmails = recipients.map(r => r.email)
//     const filteredRecipientEmails = recipientEmails.filter(email => email !== null && email !== undefined && email.trim() !== ''); // Filter out null or undefined emails
//     const recipient = memberid ? db.prepare('SELECT email FROM player WHERE id = ?').get(memberid)?.email : null;
//     const to = recipients.length > 0 ? filteredRecipientEmails.join(',') : recipient;
//     try {
//         const data = await sendEmail(filteredRecipientEmails, subject, text);
//         if(!data) {   
//             return res.status(500).json({ success: false, message: 'Failed to send email' });
//         }
//         res.json({ success: true, message: 'Email sent successfully' });
//     } catch (err) {
//         console.error('Error sending email:', err);
//         res.status(500).json({ success: false, message: 'Internal server error' });
//     }
// });
async function emailExists(email) {
    try {
        const normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail) {
            return false;
        }
        const stmt = db.prepare('SELECT EXISTS(SELECT 1 FROM player WHERE email = ?)');
        const result = stmt.get(normalizedEmail);
        return result['EXISTS(SELECT 1 FROM player WHERE email = ?)'] === 1;
    } catch (err) {
        console.error('Error checking if email exists:', err);
        return false;
    }
}

async function playerExists(first, last) {
    try {
        const stmt = db.prepare('SELECT EXISTS(SELECT 1 FROM player WHERE first = ? AND last = ?)');
        const result = stmt.get(first, last);
        return result['EXISTS(SELECT 1 FROM player WHERE first = ? AND last = ?)'] === 1;
    } catch (err) {
        console.error('Error checking if player exists:', err);
        return false;
    }
}

app.get('/announcements', (req, res) => {
    try {
        const today = formatDateToYYYYMMDD(new Date()); // Get current date in YYYY-MM-DD format
        const stmt = db.prepare(`select a.*,p.image_path, concat(p.first, ' ', p.last) as fromname  from announcement a inner join player p on 
            a.playerid=p.id where del=0 and displaytill >= ? order by priority;`);
        const announcements = stmt.all(today);
        res.json({ success: true, announcements });
    } catch (err) {
        console.error('Error fetching announcements:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/birthdays/:birthmonths', (req, res) => {
    const months = req.params.birthmonths.split(',');
    try {
        const stmt = db.prepare(`SELECT dob_month,dob_date, CONCAT(first, ' ', last) AS name FROM player WHERE dob_month IN (${months.map(() => '?').join(',')}) order by dob_date ASC`);
        const birthdays = stmt.all(...months.map(m => m.toString().padStart(2, '0')));
        res.json({ success: true, birthdays });
    } catch (err) {
        console.error('Error fetching birthdays:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});
app.put('/announcement/:id', (req, res) => {
    const announcementId = req.params.id;
    const { title, announcement, playerid, displaytill, priority } = req.body || {};
    if (typeof title !== 'string' || typeof announcement !== 'string' || typeof playerid === 'undefined' || typeof displaytill !== 'string') {
        return res.status(400).json({ success: false, message: 'Invalid announcement payload' });
    }
    try {
        const stmt = db.prepare('UPDATE announcement SET title = ?, announcement = ?, playerid = ?, displaytill = ?, priority = ? WHERE id = ?;');
        const result = stmt.run(title, announcement, playerid, displaytill, priority, announcementId);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Announcement not found' });
        }
        res.json({ success: true, message: 'Announcement updated successfully' });
    } catch (err) {
        console.error('Error updating announcement:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/announcement', (req, res) => {
    const { title, announcement, playerid, displaytill, priority } = req.body || {};
    if (typeof title !== 'string' || typeof announcement !== 'string' || typeof playerid === 'undefined' || typeof displaytill !== 'string') {
        return res.status(400).json({ success: false, message: 'Invalid announcement payload' });
    }
    try {
        const stmt = db.prepare('INSERT INTO announcement (title, announcement, playerid, displaytill, priority, del) VALUES (?, ?, ?, ?, ?, ?);');
        stmt.run(title, announcement, playerid, displaytill, priority, 0);
        res.json({ success: true, message: 'Announcement created successfully' });
    } catch (err) {
        console.error('Error creating announcement:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.delete('/announcement/:id', (req, res) => {
    const announcementId = req.params.id;
    try {
        const stmt = db.prepare('UPDATE announcement SET del = 1 WHERE id = ?;');
        const result = stmt.run(announcementId);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Announcement not found' });
        }
        res.json({ success: true, message: 'Announcement deleted successfully' });
    } catch (err) {
        console.error('Error deleting announcement:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/getplayingintentions/:playerid', (req, res) => {
    const playerId = req.params.playerid;
    try {
        const stmt = db.prepare('SELECT m1, t1, f1, ug FROM player WHERE id = ?;');
        const result = stmt.get(playerId);
        // console.log('Playing intentions for player', playerId, result);
        res.json({ success: true, intentions: result });
    } catch (err) {
        console.error('Error fetching playing intentions:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/setplayingintentions', (req, res) => {
    const { playerId, day, intention } = req.body || {};
    const allowedDays = ['m1', 't1', 'f1', 'ug'];
    if (typeof playerId === 'undefined' || !allowedDays.includes(day)) {
        return res.status(400).json({ success: false, message: 'Invalid playerId or day' });
    }
    try {
        const sql = `UPDATE player SET ${day} = ? WHERE id = ?;`;
        const stmt = db.prepare(sql);
        const result = stmt.run(intention, playerId);

        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Player not found' });
        }
        res.json({ success: true, message: 'Playing intentions updated successfully' });
    } catch (err) {
        console.error('Error updating playing intentions:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/updatepotm', (req, res) => {
    const { potmmonth, potmyear, playerid, potmplayerid, selectedPhrases } = req.body || {};
    if (
        typeof potmmonth === 'undefined' ||
        typeof potmyear === 'undefined' ||
        typeof playerid === 'undefined' ||
        typeof potmplayerid === 'undefined'
    ) {
        return res.status(400).json({ success: false, message: 'potmmonth, potmyear, playerid, and potmplayerid are required' });
    }
    const comment = selectedPhrases && selectedPhrases.length > 0 ? selectedPhrases.join(', ') : '';
    const sql = `Insert into potm (potmmonth ,potmyear,playerid,potmplayerid, comment) values(
    ?,?,?,?,?) on conflict(potmmonth,potmyear,playerid) do update set potmplayerid = ?,
    comment = ? where potmmonth = ? and potmyear =? and playerid = ?;`
    try {
        const stmt = db.prepare(sql);
        const info = stmt.run(potmmonth, potmyear, playerid, potmplayerid, comment, potmplayerid, comment, potmmonth, potmyear, playerid);
        if (info.changes === 0) {
            return res.status(404).json({ success: false, message: 'Player of the Month entry not found' });
        }
        res.json({ success: true, message: 'Player of the Month updated successfully' });
    } catch (err) {
        console.error('Error updating Player of the Month:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/getpotm/:potmmonth/:potmyear', (req, res) => {
    const { potmmonth, potmyear } = req.params;
    try {
        // const stmt = db.prepare(`SELECT player.id, player.first, player.last, player.image_path, 
        // count(player.id) as votes, 
        // json_group_array(potm.comment) AS comments_json
        // FROM player inner join potm on 
        // player.id = potm.potmplayerid WHERE potmmonth = ? AND potmyear = ? 
        // group by player.id, player.first, player.last, player.image_path order by votes desc LIMIT 3;`);
        const stmt = db.prepare(`SELECT player.id, player.first, player.last, player.image_path, 
            count(player.id) as votes, 
            group_concat(replace(replace(potm.comment, ', ', ','), ',', ', '), '  | ') AS comments_concat
            FROM player inner join potm on 
            player.id = potm.potmplayerid WHERE potmmonth = ? AND potmyear = ? 
            group by player.id, player.first, player.last, player.image_path order by votes desc LIMIT 3;`);
        const potm = stmt.all(potmmonth, potmyear);
        res.json({ success: true, potm });
    } catch (err) {
        console.error('Error fetching Player of the Month:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/getpotmwords', (req, res) => {
    try {
        const result = getPOTMWords();
        res.json(result);
    } catch (err) {
        console.error('Error fetching POTM words:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/savephrase', (req, res) => {
    const { playerid, potmplayerid, potmmonth, potmyear, potmphrase } = req.body || {};
    if (
        typeof playerid === 'undefined' ||
        typeof potmplayerid === 'undefined' ||
        typeof potmmonth === 'undefined' ||
        typeof potmyear === 'undefined' ||
        typeof potmphrase !== 'string' ||
        !potmphrase.trim()
    ) {
        return res.status(400).json({ success: false, message: 'playerid, potmplayerid, potmmonth, potmyear, and potmphrase are required' });
    }
    try {
        const stmt1 = db.prepare('SELECT comment FROM potm WHERE playerid = ? AND potmplayerid = ? AND potmmonth = ? AND potmyear = ?');
        const existing = stmt1.get(playerid, potmplayerid, potmmonth, potmyear);
        if (existing) {
            const updatedPhrase = (existing.comment === '' || existing.comment == null) ? potmphrase : `${existing.comment}, ${potmphrase}`;
            const stmt = db.prepare('UPDATE potm SET comment = ? WHERE playerid = ? AND potmplayerid = ? AND potmmonth = ? AND potmyear = ?');
            stmt.run(updatedPhrase, playerid, potmplayerid, potmmonth, potmyear);
        } else {
            const stmt = db.prepare('INSERT INTO potm (playerid, potmplayerid, potmmonth, potmyear, comment) VALUES (?, ?, ?, ?, ?)');
            stmt.run(playerid, potmplayerid, potmmonth, potmyear, potmphrase);
        }
        res.json({ success: true, message: 'Phrase saved successfully' });
    } catch (err) {
        console.error('Error saving phrase:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.post('/clearpotmcomments/:potmmonth/:potmyear/:playerid', (req, res) => {
    const { potmmonth, potmyear, playerid } = req.params;
    try {
        const stmt = db.prepare('UPDATE potm SET comment = \'\' WHERE playerid = ? AND potmmonth = ? AND potmyear = ?');
        stmt.run(playerid, potmmonth, potmyear);
        res.json({ success: true, message: 'POTM comments cleared successfully' });
    } catch (err) {
        console.error('Error clearing POTM comments:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/celebrations', (req, res) => {
    try {
        const stmt = db.prepare('SELECT * FROM celebration where archive = 0');
        const celebrations = stmt.all();
        res.json({ success: true, celebrations });
    } catch (err) {
        console.error('Error fetching celebrations:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/getvoteinfo/:playerid/:potmmonth/:potmyear', (req, res) => {
    const playerId = req.params.playerid;
    const potmmonth = req.params.potmmonth;
    const potmyear = req.params.potmyear;
    try {
        const stmt = db.prepare('SELECT potmmonth, potmyear, potmplayerid FROM potm WHERE playerid = ? AND potmmonth = ? AND potmyear = ?;');
        const info = stmt.get(playerId, potmmonth, potmyear);
        if (!info) {
            return res.json({ success: true, message: 'You have not voted yet' });
        }
        res.json({ success: true, message: 'You have already voted' });
    } catch (err) {
        console.error('Error fetching vote info:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

// In this version the celebration images are sent along with the celebration details 
// So, there is no need to upload images separately. 
// Accept multipart/form-data with optional file field 'celebrationimages' for updates
app.post('/celebration2', (req, res, next) => {
    celebrationMultiUpload.array('celebrationimages', 10)(req, res, (err) => {
        if (err) {
            console.error('Multer failed:', err);
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ success: false, message: err.message });
            }
            return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
        }
        next();
    });
}, (req, res) => {
    // const data = req.body;
    const { createdByPlayerId, celebrationName, celebrationDate, celebrationDescription } = req.body || {};
    if (
        typeof createdByPlayerId === 'undefined' ||
        typeof celebrationName !== 'string' || !celebrationName.trim() ||
        typeof celebrationDate !== 'string' || !celebrationDate.trim()
    ) {
        return res.status(400).json({ success: false, message: 'createdByPlayerId, celebrationName, and celebrationDate are required' });
    }
    let celebrationId;
    try {
        const stmt = db.prepare('INSERT INTO celebration (createdbyplayerid, celebrationname, celebrationdate, celebrationdescription) VALUES (?, ?, ?, ?)');
        const result = stmt.run(createdByPlayerId, celebrationName, celebrationDate, celebrationDescription);
        if (result.changes === 0) {
            return res.status(400).json({ success: false, message: 'Failed to create celebration' });
        }
        celebrationId = result.lastInsertRowid;

        const stmt2 = db.prepare('INSERT INTO celebrationimages (celebrationid, image_path) VALUES (?, ?)');
        for (const file of req.files) {
            stmt2.run(celebrationId, file.key || file.location || file.filename);
        }
        const filesadded = req.files ? req.files.map(f => ({ key: f.key, url: f.location })) : [];
        res.json({ success: true, celebrationid: celebrationId, files: filesadded, message: 'Celebration added successfully' });
    } catch (err) {
        console.error('Error adding celebration:', err);
        if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            res.status(400).json({ success: false, message: 'Celebration with the same name already exists' });
        } else {
            res.status(500).json({ success: false, message: 'Internal server error' });
        }
    }
});

app.delete('/celebration/:celebrationid', (req, res) => {
    const { celebrationid } = req.params;
    try {
        const stmt = db.prepare('Update celebration SET archive = 1 WHERE id = ?');
        const result = stmt.run(celebrationid);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Celebration not found' });
        }
        res.json({ success: true, message: 'Celebration deleted successfully' });
    } catch (err) {
        console.error('Error deleting celebration:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.delete('/celebration/image/:id', (req, res) => {
    const { id } = req.params;
    try {
        const stmt = db.prepare('Update celebrationimages SET archive = 1 WHERE Id = ?');
        const result = stmt.run(id);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Celebration image not found' });
        }
        res.json({ success: true, message: 'Celebration image deleted successfully' });
    } catch (err) {
        console.error('Error deleting celebration image:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});


//using the version suggested by GPT
// app.post('/celebration/image',celebrationUpload.single('playerImage'), (req, res) => {
//     const { celebrationid } = req.body;
//     try {
//         const image_path = req.newfilename;
//         const stmt = db.prepare('insert into celebrationimages (celebrationid, image_path) VALUES (?, ?)');
//         stmt.run(celebrationid, image_path);
//         res.json({ success: true, message: 'Image uploaded successfully' });
//     } catch (err) {
//         console.error('Error uploading image:', err);
//         res.status(500).json({ success: false, message: 'Internal server error' });
//     }
// });

// Following works but uploads only one file
// app.post('/celebration/image', (req, res, next) => {
//     celebrationUpload.single('playerImage')(req, res, (err) => {
//         if (err) {
//             console.error('Multer failed:', err);
//             if (err instanceof multer.MulterError) {
//                 return res.status(400).json({ success: false, message: err.message });
//             }
//             return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
//         }
//         next();
//     });
// }, (req, res) => {
//     console.log('body:', req.body);
//     console.log('file:', req.file);
//     console.log('location:', req.file.key);

//     if (!req.file) {
//         return res.status(400).json({ success: false, message: 'No file received (playerImage)' });
//     }

//     try {
//         const { celebrationid } = req.body;
//         const image_path = req.newFileName;
//         const stmt = db.prepare('insert into celebrationimages (celebrationid, image_path) VALUES (?, ?)');
//         stmt.run(celebrationid, image_path);
//         res.json({ success: true, message: 'Image uploaded successfully' });
//     } catch (err) {
//         console.error('Error uploading image:', err);
//         res.status(500).json({ success: false, message: 'Internal server error' });
//     }

// });
// Above works but uploads only one file


app.post('/celebration/images', (req, res, next) => {
    celebrationMultiUpload.array('celebrationImages', 10)(req, res, (err) => {
        if (err) {
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ success: false, message: err.message });
            }
            return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
        }
        next();
    });
}, (req, res) => {
    try {
        const { celebrationid } = req.body || {};

        if (!celebrationid) {
            return res.status(400).json({ success: false, message: 'celebrationid is required' });
        }
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ success: false, message: 'No files uploaded' });
        }

        const stmt = db.prepare('INSERT INTO celebrationimages (celebrationid, image_path) VALUES (?, ?)');
        for (const file of req.files) {
            stmt.run(celebrationid, file.key || file.location || file.filename);
        }

        res.json({
            success: true,
            count: req.files.length,
            files: req.files.map(f => ({ key: f.key, url: f.location }))
        });
    } catch (err) {
        console.error('Error uploading celebration images:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.delete('/blogcomment/:commentid', (req, res) => {
    const { commentid } = req.params;
    try {
        const stmt = db.prepare('DELETE FROM blogcomments WHERE id = ?');
        const result = stmt.run(commentid);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Comment not found or already deleted' });
        }
        res.json({ success: true, message: 'Comment deleted successfully' });
    } catch (err) {
        console.error('Error deleting comment:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});


app.delete('/blog/:blogid', (req, res) => {
    const { blogid } = req.params;
    try {
        const stmt = db.prepare('DELETE FROM blogs WHERE id = ?');
        const result = stmt.run(blogid);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Blog not found or already deleted' });
        }
        res.json({ success: true, message: 'Blog deleted successfully' });
    } catch (err) {
        console.error('Error deleting blog:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});


app.post('/blogtitle', async (req, res) => {
    try {
        const { blogtitle, playerid } = req.body || {};
        if (typeof blogtitle !== 'string' || !blogtitle.trim() || typeof playerid === 'undefined') {
            return res.status(400).json({ valid: false, message: 'blogtitle and playerid are required' });
        }
        //if blogtitle already exists, return the blogid
        //if blogtitle does not exist, create a new blog with the title and return the new blogid
        const existingBlog = db.prepare('SELECT id FROM blogs WHERE title = ? and playerid = ?').get(blogtitle, playerid);
        if (existingBlog) {
            return res.status(200).json({ valid: true, blogid: existingBlog.id, message: 'The title already exists. Returning the existing blogid.' });
        }
        const stmt = db.prepare('INSERT INTO blogs (title, playerid) VALUES (?, ?);');
        const info = stmt.run(blogtitle, playerid);
        const blogid = info.changes == 0 ? null : info.lastInsertRowid;
        if (!blogid) return res.status(400).json({ valid: false, message: 'Blog could not be created. Please try again.' })
        return res.status(200).json({ valid: true, blogid })
    } catch (err) {
        res.status(500).json({ success: false, message: `Internal server error: ${err}` })
    }
})

app.post('/blogcomment/:blogid', async (req, res) => {
    const { blogid } = req.params;
    const { playerid, comment } = req.body || {};
    if (typeof playerid === 'undefined' || typeof comment !== 'string' || !comment.trim()) {
        return res.status(400).json({ success: false, message: 'playerid and comment are required' });
    }
    const createdDate = new Date().toDateString();
    try {
        const stmt = db.prepare('INSERT INTO blogcomments (blogid, playerid, createddate, comment) VALUES (?, ?, ?, ?);');
        const result = stmt.run(blogid, playerid, createdDate, comment);
        if (result.changes === 0) {
            return res.status(400).json({ success: false, message: 'Failed to add comment. Please try again.' });
        }
        res.json({ success: true, message: 'Comment added successfully' });
    } catch (err) {
        console.error('Error adding comment:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});
app.post('/blog/images', (req, res, next) => {
    blogMultiUpload.array('blogimages', 10)(req, res, (err) => {
        if (err) {
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ success: false, message: err.message });
            }
            return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
        }
        next();
    });
}, (req, res) => {
    try {
        // const {blogid} = req.params;
        const { blogid } = req.body || {};

        if (!blogid) {
            return res.status(400).json({ success: false, message: 'blogid is required' });
        }
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ success: false, message: 'No files uploaded' });
        }

        // const stmt = db.prepare('INSERT INTO celebrationimages (celebrationid, image_path) VALUES (?, ?)');
        // for (const file of req.files) {
        //     stmt.run(celebrationid, file.key || file.location || file.filename);
        // }

        res.json({
            success: true,
            count: req.files.length,
            links: req.files.map(f => ({
                originalname: f.originalname,
                key: f.key,
                url: f.location
            }))
        });
    } catch (err) {
        console.error('Error uploading blog images:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.get('/celebration/:celebrationid/images', async (req, res) => {
    const { celebrationid } = req.params;
    try {
        const stmt = db.prepare('SELECT id, image_path FROM celebrationimages WHERE celebrationid = ? and archive = 0');
        const images = stmt.all(celebrationid);
        res.json(images.map(img => ({ id: img.id, url: `https://rbcstorage.sfo3.digitaloceanspaces.com/${img.image_path}` })));
    } catch (err) {
        console.error('Error fetching celebration images:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

// send email
app.post('/sendemail', async (req, res) => {
    //playerid is the id of the sender
    const { mailinglistId, individualEmails, playerid, subject, text } = req.body || {};
    const normalizedIndividualEmails = normalizeEmailList(individualEmails);
    const recipientEmails = mailinglistId ? getMailingListEmails(mailinglistId).emails : normalizedIndividualEmails;
    if (!Array.isArray(recipientEmails)) {
        return res.status(400).json({ success: false, message: 'No valid recipient list was provided' });
    }
    const filteredRecipientEmails = normalizeEmailList(recipientEmails);
    if (filteredRecipientEmails.length === 0) {
        return res.status(400).json({ success: false, message: 'No valid email addresses found for the selected mailing list' });
    }

    //save the information in the emails table for record keeping
    //and once it is saved, send the email with information about
    //the emailid so that we can track the email events in the emails table
    const date = new Date().toDateString();
    const stmt = db.prepare('INSERT INTO emails (senttoemail, sentbyplayerid, subject, emailtext, sentdate) VALUES (?, ?, ?, ?, ?)');
    const numEmails = filteredRecipientEmails.length;
    let savedCount = 0;
    let sentCount = 0;

    await Promise.all(filteredRecipientEmails.map(async email => {
        console.log('Email sent to:', email);
        const result = stmt.run(email, playerid, subject, text, date);
        const emailid = result.lastInsertRowid;
        if (emailid) {
            savedCount++;
            //now we send the email
            const data = await sendEmail({
                addresses: [email],
                subject,
                text,
                emailid
            });
            if ((data && data.status === 200)) {
                sentCount++;
            }
        }
    }));
    if (savedCount !== numEmails) {
        return res.json({ success: false, message: 'Some Emails were sent but not saved to the database' });
    }
    if (sentCount !== numEmails) {
        return res.json({ success: false, message: 'Some Emails were saved but not sent successfully' });
    }
    return res.json({ success: true, message: 'Email sent and saved successfully' });

});




// webhook endpoints for mailgun to track email events like accepted, delivered, unsubscribed etc. The endpoints verify the signature sent by mailgun to ensure that the request is coming from mailgun and then log the event data. These endpoints can be extended to update the database or perform other actions based on the email events.
app.post('/emailaccepted', checkAuthenticity, (req, res) => {

    try {
        const eventData = req.body?.['event-data'];
        if (!eventData || typeof eventData !== 'object') {
            return res.status(400).json({ message: 'Missing event-data payload' });
        }
        const uservariable = eventData['user-variables'];
        const emailid = uservariable ? uservariable.emailid : null;
        const messageId = eventData.message?.headers?.['message-id'] || null;
        const storageKey = eventData.storage ? eventData.storage.key : null;
        if (!emailid || !messageId) {
            return res.status(400).json({ message: 'Email ID or Message ID not found in user variables' });
        }
        //now we can update the emails table to set the status of the email to accepted based on the emailid    if (emailid) {
        const stmt = db.prepare('UPDATE emails SET accepted = ?, messageid = ?, storagekey = ? WHERE id = ?');
        stmt.run("Yes", messageId, storageKey, emailid);
    } catch (err) {
        return res.status(500).json({ message: 'Internal server error' });
    }
    return res.status(200).json({ message: 'Email accepted event processed successfully' });
});

function checkAuthenticity(req, res, next) {
    let verified = false;
    try {
        const signature = req.body?.signature;
        if (!signature) {
            return res.status(400).json({ message: 'Missing signature' });
        }
        verified = verify({
            timestamp: signature.timestamp || req.body.timestamp,
            token: signature.token || req.body.token,
            signature: signature.signature || signature,
            signingKey: process.env.MAILGUN_SIGNING_KEY
        })
    } catch (err) {
        console.error('Error verifying signature:', err);
        return res.status(400).json({ message: 'Error verifying signature' });
    }
    if (!verified) {
        console.error('Invalid signature for email event');
        return res.status(400).json({ message: 'Invalid signature' });
    }
    next();
}
app.post('/emailunsubscribe', checkAuthenticity, (req, res) => {
    console.log('Email unsubscribe endpoint hit with data:');
    console.log(req.body?.signature);
    console.log(req.body?.['event-data']);
    res.json({ message: 'Welcome to the RBC API' });
});

app.post('/emaildelivered', checkAuthenticity, (req, res) => {
    try {
        const eventData = req.body?.['event-data'];
        if (!eventData || typeof eventData !== 'object') {
            return res.status(400).json({ message: 'Missing event-data payload' });
        }
        const uservariable = eventData['user-variables'];
        const emailid = uservariable ? uservariable.emailid : null;
        const storageKey = eventData.storage ? eventData.storage.key : null;
        if (!emailid) {
            return res.status(400).json({ message: 'Email ID not found in user variables' });
        }
        //now we can update the emails table to set the status of the email to delivered based on the emailid    if (emailid) {
        const stmt = db.prepare('UPDATE emails SET delivered = ? , storagekey = ? WHERE id = ?');
        stmt.run("Yes", storageKey, emailid);
    } catch (err) {
        return res.status(500).json({ message: 'Internal server error' });
    }
    return res.status(200).json({ message: 'Email delivered event processed successfully' });
});

// End of mailgun webhook endpoints
// Email replies 
// app.post('/emailreplies',checkAuthenticity, (req, res) => {
app.post('/emailreplies', emailReplyUpload.any(), checkAuthenticity, (req, res) => {

    const messageId = req.body['In-Reply-To'] ? req.body['In-Reply-To'].slice(1, -1) : null;
    const reply = req.body['body-plain'] || null;

    if (!messageId || !reply) {
        console.error('Message ID or reply body not found in email replies event');
        return res.status(400).json({ message: 'Message ID or reply body not found' });
    }
    //save the reply in the database 
    const stmt = db.prepare('UPDATE emails Set reply = ? WHERE messageid = ?');
    stmt.run(reply, messageId);

    res.json({ sucess: true })

});
// End of email replies handling

app.get('/emails', (req, res) => {
    try {
        const result = getEmails();
        if (!result.success) {
            return res.status(500).json({ success: false, message: result.message });
        }
        return res.status(200).json(result);
    } catch (err) {
        res.status(500).json({ success: false, message: err });
    }
});

app.get('/blogsdata', (req, res) => {
    try {
        const stmt = db.prepare(`SELECT b.*, concat(p.first, ' ', p.last) as author FROM blogs b inner join player p on b.playerid = p.id order by createddate desc;`);
        const blogs = stmt.all();
        res.json({ success: true, blogs });
    } catch (err) {
        console.error('Error fetching blogs:', err);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
});

app.put('/blog', (req, res) => {
    const { blogid, blog } = req.body || {};
    if (typeof blogid === 'undefined' || typeof blog !== 'string') {
        return res.status(400).json({ success: false, message: 'blogid and blog are required' });
    }
    try {
        const stmt = db.prepare('Update blogs set blog=? where id=?')
        const result = stmt.run(blog, blogid)
        if (result.changes === 0) {
            res.status(400).json({ success: false, message: `The blog could not be saved` })
        }
        if (result.changes === 1) {
            res.status(200).json({ success: true, message: `The blog was saved successfully` })
        }
    } catch (err) {
        console.log('Error saving blog:', err);
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.get('/blogs/:id', (req, res) => {
    try {
        const { id } = req.params
        const stmt = db.prepare(`SELECT b.*, concat(p.first, ' ', p.last) as author FROM blogs b inner join player p on b.playerid = p.id where b.id = ?;`);

        const blog = stmt.get(id);
        res.json({ blog });
    } catch (err) {
        console.error('Error fetching blogs:', err);;
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.get('/blogcomments/:blogid', (req, res) => {
    try {
        const { blogid } = req.params;
        const stmt = db.prepare(`SELECT bc.*, concat(p.first, ' ', p.last) as commenter FROM blogcomments bc inner join player p on bc.playerid = p.id where bc.blogid = ? order by id desc;`);
        const comments = stmt.all(blogid);
        res.json({ success: true, comments });
    } catch (err) {
        console.error('Error fetching blog comments:', err);;
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.post('/conventioncard', (req, res) => {
    const payload = req.body || {};
    try {
        // console.log(Object.values(payload))
        
        const playerid = payload.playerid;
        const card_name = payload.card_name?.trim() ?? 'No card name';
        const permission_level = payload.permission_level;
        const shareWith = payload.sharecardwithselect;
        console.log('Player ID:', playerid, 'Card Name:', card_name, 'Share With Player ID:', shareWith, 'Permission Level:', permission_level);
        
        // create a transaction to ensure all inserts succeed or fail together
        const transaction = db.transaction((playerid,card_name,shareWith, permission_level) => {
            
            // we first add an entry in the convention_card table to get the card id
            const cardStmt = db.prepare(`INSERT INTO convention_cards (created_by, card_name) VALUES (?, ?)`);
            console.log(cardStmt.source);
            const cardResult = cardStmt.run(playerid, card_name);
            if (cardResult.changes === 0) {
                console.log('Failed to insert into convention_cards table');
                throw new Error('The convention card could not be created');
            }
            const cardId = cardResult.lastInsertRowid;
            console.log('Card ID:', cardId);
            
            // we add the card id to the payload so it can be used in the convention_card_details insert
            payload.card_id = cardId;
            // we remove sharecardwithselect and other non-detail keys from the payload
            const keys = Object.keys(payload).filter(k => k !== 'sharecardwithselect' && k !== 'card_name' && k !== 'playerid' && k !== 'permission_level');
            
            const stmt = db.prepare(`INSERT INTO convention_card_details (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`);
            console.log(stmt.source);
            const result = stmt.run(...keys.map(k => payload[k]));
            if (result.changes === 0) {
                console.log('Failed to insert intoconvention_card_details table');
                throw new Error('The convention card could not be created');
            }
            
            // the convention card id returned is now used to create a record in
            // the convention_card_shares table
            console.log('Share with:', shareWith);
            if(shareWith){
                const shareStmt = db.prepare(`INSERT INTO convention_card_shares (card_id, shared_with, permission_level) VALUES (?, ?, ?)`);
                console.log(shareStmt.source);
                const result =shareStmt.run(cardId, shareWith, permission_level);
                if (result.changes === 0) {
                    console.log('Failed to insert into convention_card_shares table');
                    throw new Error('The convention card could not be shared');
                }
            }
        })

        transaction(playerid, card_name, shareWith, permission_level);

        res.json({ success: true, message: 'Convention card created successfully' });
    } catch (err) {
        console.error('Error creating convention card:', err);
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.get('/conventioncard/:playerid', (req, res) => {
    const { playerid } = req.params;
    if (!playerid) {
        return res.status(400).json({ success: false, message: 'playerid is required' });
    }
    try {
        // if playerid is 'all', fetch all convention cards, otherwise fetch by playerid
        let stmt;
        if (playerid === 'all') {
            stmt = db.prepare(`SELECT CCD.partnershipnameinput,
                CC.* from convention_card_details as CCD inner join convention_cards as CC
                on CCD.card_id = CC.id order by CC.favorite desc`);
        } else {
            stmt = db.prepare(`SELECT CCD.partnershipnameinput,CCS.permission_level, CC.* from convention_card_details as CCD 
                inner join convention_cards as CC on CCD.card_id = CC.id left outer join convention_card_shares as CCS 
                on CC.id = CCS.card_id WHERE CC.created_by = ? or CCS.shared_with = ?`);
        }
        const conventionCard = playerid === 'all' ? stmt.all() : stmt.all(playerid, playerid);
        res.json(conventionCard);
    } catch (err) {
        console.error('Error fetching convention card metadata:', err);
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.put('/conventioncard', (req, res) => {
    const payload = req.body || {};
    try {
        if (!payload.card_id) {
            res.status(400).json({ success: false, message: 'card_id is required for updating a convention card' });
            return;
        }
        const cardId = payload.card_id;
        const card_name = payload.card_name;
        const shareWith = payload.sharecardwithselect;
        const permission_level = payload.permission_level;

        // create a transaction to ensure all inserts succeed or fail together
        const transaction = db.transaction((cardId,card_name,shareWith,permission_level) => {
            const cardStmt = db.prepare(`UPDATE convention_cards SET card_name = ? WHERE id = ?`);
            const cardResult = cardStmt.run(card_name, cardId);
            if (cardResult.changes === 0) {
                throw new Error('The convention card could not be updated');
            }
        
            // we remove playerid, card_name, card_id and sharecardwithselect from the payload
            const keys = Object.keys(payload).filter(k => k !== 'sharecardwithselect' && k !== 'card_name' && k !== 'playerid' && k !== 'card_id' && k !== 'permission_level');
            console.log(`${keys.map(k => `${k} = ?`).join(',')}`)
            console.log(`${[...keys.map(k => payload[k])]}`)
            const stmt = db.prepare(`UPDATE convention_card_details SET ${keys.map(k => `${k} = ?`).join(',')} WHERE card_id = ?`);
            const result = stmt.run(...keys.map(k => payload[k]), cardId);
            if (result.changes === 0) {
                throw new Error('The convention card details could not be updated');
            }

            // currently, we only handle sharing with one player at a time
            // if shareWith is provided, we update the convention_card_shares table accordingly
            console.log('Share with:', shareWith);
            if(shareWith){
                const shareStmt = db.prepare(`UPDATE convention_card_shares SET shared_with = ?, permission_level = ? WHERE card_id = ?`);
                const result = shareStmt.run(shareWith, permission_level, cardId);
                if (result.changes === 0) {
                    throw new Error('The convention card share information could not be updated')
                }
            }

        });

        transaction(cardId, card_name, shareWith, permission_level);

        res.json({ success: true, message: 'Convention card updated successfully' });
    } catch (err) {
        console.error('Error updating convention card:', err);
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.get('/conventioncarddetails/:cardId', (req, res) => {
    const cardId = req.params.cardId;
    try {
        const cardStmt = db.prepare(`SELECT CC.*,CCD.*,CCS.* FROM convention_cards CC inner join convention_card_details CCD 
            ON CC.id = CCD.card_id left join convention_card_shares CCS ON CC.id = CCS.card_id WHERE CC.id = ?`);
        const card = cardStmt.get(cardId);
        if (!card) {
            res.status(404).json({ success: false, message: 'Convention card not found' });
            return;
        }
        const detailsStmt = db.prepare(`SELECT * FROM convention_card_details WHERE card_id = ?`);
        const details = detailsStmt.all(cardId);
        res.json({ ...card, details });
    } catch (err) {
        console.error('Error fetching convention card details:', err);
        res.status(500).json({ success: false, message: `Server error: ${err}` });
    }
});

app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});
