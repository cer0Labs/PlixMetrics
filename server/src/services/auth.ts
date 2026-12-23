
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../db/index.js';

// Values published in this repository: anyone could sign their own admin token with them.
const INSECURE_JWT_SECRETS = [
    'plixmetrics-secret-key-change-me',
    'change_this_to_a_secure_random_string'
];

// system_config key holding the generated JWT secret
const JWT_SECRET_CONFIG = 'jwt_secret';

interface SystemConfig {
    key: string;
    value: string;
}

/**
 * The secret that signs the session tokens: JWT_SECRET if set to a private value, otherwise
 * a random one generated on first start and kept in the database so sessions survive restarts.
 */
function resolveJwtSecret(): string {
    const envSecret = process.env.JWT_SECRET ?? '';
    const isInsecure = INSECURE_JWT_SECRETS.includes(envSecret.trim());

    if (envSecret.trim() && !isInsecure) {
        return envSecret;
    }
    if (isInsecure) {
        console.warn('[Auth] Ignoring JWT_SECRET: it is a publicly known example value. Using the generated secret instead.');
    }

    db.prepare('INSERT OR IGNORE INTO system_config (key, value) VALUES (?, ?)')
        .run(JWT_SECRET_CONFIG, crypto.randomBytes(32).toString('hex'));
    const row = db.prepare('SELECT value FROM system_config WHERE key = ?').get(JWT_SECRET_CONFIG) as SystemConfig;
    return row.value;
}

const JWT_SECRET = resolveJwtSecret();

export class AuthService {
    // Check if the system has been set up (admin user exists)
    static isSetupComplete(): boolean {
        const stmt = db.prepare('SELECT value FROM system_config WHERE key = ?');
        const res = stmt.get('admin_pass_hash');
        return !!res;
    }

    // Setup the admin user
    static async setup(password: string): Promise<boolean> {
        if (this.isSetupComplete()) {
            return false;
        }

        const salt = await bcrypt.genSalt(10);
        const hash = await bcrypt.hash(password, salt);

        const insert = db.prepare('INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)');
        const insertMany = db.transaction(() => {
            insert.run('admin_pass_hash', hash);
            insert.run('setup_completed_at', new Date().toISOString());
        });

        insertMany();
        return true;
    }

    // Verify credentials
    static async verify(password: string): Promise<boolean> {
        const stmt = db.prepare('SELECT value FROM system_config WHERE key = ?');
        const row = stmt.get('admin_pass_hash') as SystemConfig | undefined;

        if (!row) return false;

        return bcrypt.compare(password, row.value);
    }

    // Generate JWT token
    static generateToken(): string {
        return jwt.sign({ role: 'admin' }, JWT_SECRET, { expiresIn: '7d' });
    }

    // Verify JWT token
    static verifyToken(token: string): any {
        try {
            return jwt.verify(token, JWT_SECRET);
        } catch (e) {
            return null;
        }
    }
}
