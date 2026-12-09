const request = require('supertest');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-key';

const mockQuery = jest.fn();

jest.mock('../src/config/db', () => ({
  getPool: () => ({ query: mockQuery }),
  pingDatabase: jest.fn(async () => {
    const [rows] = await mockQuery('SELECT 1 AS ok');
    return rows[0]?.ok === 1;
  }),
  initDatabase: jest.fn(),
  closePool: jest.fn(),
}));

const { createApp } = require('../src/app');

describe('Auth & Health API', () => {
  let app;

  beforeEach(() => {
    app = createApp();
    mockQuery.mockReset();
  });

  describe('GET /health & /metrics', () => {
    it('returns 200 when MySQL is reachable', async () => {
      mockQuery.mockResolvedValueOnce([[{ ok: 1 }]]);

      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.database).toBe('connected');
    });

    it('returns 503 when MySQL is unreachable', async () => {
      mockQuery.mockRejectedValueOnce(new Error('Connection refused'));

      const res = await request(app).get('/health');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('error');
      expect(res.body.database).toBe('disconnected');
    });

    it('exposes Prometheus metrics at /metrics', async () => {
      const res = await request(app).get('/metrics');
      expect(res.status).toBe(200);
      expect(res.text).toContain('http_requests_total');
    });
  });

  describe('POST /api/auth/signup', () => {
    it('creates a new user and returns a JWT token', async () => {
      mockQuery
        .mockResolvedValueOnce([[]]) // SELECT existing email -> none
        .mockResolvedValueOnce([{ insertId: 42 }]); // INSERT user

      const res = await request(app).post('/api/auth/signup').send({
        name: 'Alice Johnson',
        email: 'alice@example.com',
        password: 'Password123!',
      });

      expect(res.status).toBe(201);
      expect(res.body.token).toBeTruthy();
      expect(res.body.user).toMatchObject({
        id: 42,
        name: 'Alice Johnson',
        email: 'alice@example.com',
      });
      expect(res.body.user.password_hash).toBeUndefined();
    });

    it('rejects duplicate email with 409', async () => {
      mockQuery.mockResolvedValueOnce([[{ id: 1 }]]);

      const res = await request(app).post('/api/auth/signup').send({
        name: 'Alice Johnson',
        email: 'alice@example.com',
        password: 'Password123!',
      });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/already exists/i);
    });

    it('rejects short password with 400', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        name: 'Alice',
        email: 'alice@example.com',
        password: '123',
      });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/at least 8/i);
    });
  });

  describe('POST /api/auth/login & GET /api/auth/me', () => {
    it('logs in valid user and accesses protected /me route', async () => {
      const hash = await bcrypt.hash('Password123!', 10);
      mockQuery
        .mockResolvedValueOnce([
          [
            {
              id: 7,
              name: 'Bob Smith',
              email: 'bob@example.com',
              password_hash: hash,
              created_at: '2026-01-01T00:00:00.000Z',
            },
          ],
        ])
        .mockResolvedValueOnce([
          [
            {
              id: 7,
              name: 'Bob Smith',
              email: 'bob@example.com',
              created_at: '2026-01-01T00:00:00.000Z',
            },
          ],
        ]);

      const loginRes = await request(app).post('/api/auth/login').send({
        email: 'bob@example.com',
        password: 'Password123!',
      });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.token).toBeTruthy();

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${loginRes.body.token}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe('bob@example.com');
    });

    it('rejects wrong password with 401', async () => {
      const hash = await bcrypt.hash('Password123!', 10);
      mockQuery.mockResolvedValueOnce([
        [
          {
            id: 7,
            name: 'Bob Smith',
            email: 'bob@example.com',
            password_hash: hash,
          },
        ],
      ]);

      const res = await request(app).post('/api/auth/login').send({
        email: 'bob@example.com',
        password: 'WrongPassword!',
      });

      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/invalid/i);
    });

    it('rejects unauthenticated access to /api/auth/me', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
    });
  });
});
