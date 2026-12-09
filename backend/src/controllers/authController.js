const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { getPool } = require('../config/db');
const { authEventsTotal } = require('../middleware/metrics');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );
}

function sanitizeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
  };
}

async function signup(req, res, next) {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 100) {
      authEventsTotal.inc({ event: 'signup', outcome: 'validation_error' });
      return res.status(400).json({ error: 'Name must be between 2 and 100 characters' });
    }
    if (!EMAIL_REGEX.test(email)) {
      authEventsTotal.inc({ event: 'signup', outcome: 'validation_error' });
      return res.status(400).json({ error: 'Please provide a valid email address' });
    }
    if (password.length < 8) {
      authEventsTotal.inc({ event: 'signup', outcome: 'validation_error' });
      return res.status(400).json({ error: 'Password must be at least 8 characters long' });
    }

    const db = getPool();
    const [existing] = await db.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
    if (existing.length > 0) {
      authEventsTotal.inc({ event: 'signup', outcome: 'conflict' });
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name, email, passwordHash]
    );

    const user = {
      id: result.insertId,
      name,
      email,
      createdAt: new Date().toISOString(),
    };
    const token = signToken(user);

    authEventsTotal.inc({ event: 'signup', outcome: 'success' });
    return res.status(201).json({
      message: 'Account created successfully',
      user,
      token,
    });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      authEventsTotal.inc({ event: 'signup', outcome: 'conflict' });
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!EMAIL_REGEX.test(email) || !password) {
      authEventsTotal.inc({ event: 'login', outcome: 'validation_error' });
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const db = getPool();
    const [rows] = await db.query(
      'SELECT id, name, email, password_hash, created_at FROM users WHERE email = ? LIMIT 1',
      [email]
    );

    if (rows.length === 0) {
      authEventsTotal.inc({ event: 'login', outcome: 'invalid_credentials' });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const userRow = rows[0];
    const isValid = await bcrypt.compare(password, userRow.password_hash);
    if (!isValid) {
      authEventsTotal.inc({ event: 'login', outcome: 'invalid_credentials' });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = sanitizeUser(userRow);
    const token = signToken(user);

    authEventsTotal.inc({ event: 'login', outcome: 'success' });
    return res.status(200).json({
      message: 'Login successful',
      user,
      token,
    });
  } catch (err) {
    return next(err);
  }
}

async function me(req, res, next) {
  try {
    const db = getPool();
    const [rows] = await db.query(
      'SELECT id, name, email, created_at FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.status(200).json({ user: sanitizeUser(rows[0]) });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  signup,
  login,
  me,
};
