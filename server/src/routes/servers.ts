import { Router } from 'express';
import axios from 'axios';
import db from '../db/index.js';
import { PlexServer, ServerType, SERVER_TYPES } from '../types.js';
import { clearServerCaches } from '../services/cache.js';
import { testJellyfinConnection } from '../services/jellyfin.js';

const router = Router();

const SERVER_LABELS: Record<ServerType, string> = {
    tautulli: 'Tautulli',
    jellyfin: 'Jellyfin'
};

function cleanServerUrl(url: string): string {
    let cleanUrl = url.replace(/\/$/, '');
    if (!cleanUrl.startsWith('http')) {
        cleanUrl = `http://${cleanUrl}`;
    }
    return cleanUrl;
}

/**
 * Resolves to true if the server accepts the API key, false if it answers but rejects it.
 * Throws if the server cannot be reached.
 */
async function testConnection(type: ServerType, url: string, apiKey: string): Promise<boolean> {
    if (type === 'jellyfin') {
        return testJellyfinConnection(url, apiKey);
    }

    const response = await axios.get(`${url}/api/v2`, {
        params: { apikey: apiKey, cmd: 'get_activity' },
        timeout: 5000
    });
    return response.data.response.result === 'success';
}

type ServerInput =
    | { ok: true; name: string; type: ServerType; url: string; apiKey: string }
    | { ok: false; error: string };

/**
 * Validates a server from a request body and checks that it can be reached.
 */
async function verifyServerInput(body: any): Promise<ServerInput> {
    const { name, tautulli_url, api_key } = body;
    const type: ServerType = body.type ?? 'tautulli';

    if (!name || !tautulli_url || !api_key) {
        return { ok: false, error: 'Missing required fields: name, tautulli_url, api_key' };
    }
    if (!SERVER_TYPES.includes(type)) {
        return { ok: false, error: `Invalid server type: ${type}` };
    }

    const url = cleanServerUrl(tautulli_url);
    const label = SERVER_LABELS[type];

    try {
        if (!(await testConnection(type, url, api_key))) {
            return { ok: false, error: `Invalid API Key or ${label} unreachable` };
        }
    } catch (error) {
        console.error('[Servers] Connection test failed:', error);
        return { ok: false, error: `Could not connect to ${label} instance` };
    }

    return { ok: true, name, type, url, apiKey: api_key };
}

/**
 * GET /api/servers - List all servers
 */
router.get('/', (req, res) => {
    try {
        const stmt = db.prepare('SELECT id, name, type, tautulli_url, api_key_secret, created_at FROM servers ORDER BY created_at DESC');
        const servers = stmt.all();
        res.json(servers);
    } catch (error) {
        console.error('[Servers] Error listing servers:', error);
        res.status(500).json({ error: 'Failed to list servers' });
    }
});

/**
 * POST /api/servers - Add a new server
 */
router.post('/', async (req, res) => {
    const input = await verifyServerInput(req.body);
    if (!input.ok) {
        return res.status(400).json({ error: input.error });
    }

    // Save to database
    try {
        const stmt = db.prepare('INSERT INTO servers (name, type, tautulli_url, api_key_secret) VALUES (?, ?, ?, ?)');
        const result = stmt.run(input.name, input.type, input.url, input.apiKey);
        clearServerCaches();

        res.json({
            success: true,
            message: 'Server added successfully',
            id: result.lastInsertRowid
        });
    } catch (error) {
        console.error('[Servers] Error adding server:', error);
        res.status(500).json({ error: 'Failed to save server' });
    }
});

/**
 * PUT /api/servers/:id - Update a server
 */
router.put('/:id', async (req, res) => {
    const { id } = req.params;

    const input = await verifyServerInput(req.body);
    if (!input.ok) {
        return res.status(400).json({ error: input.error });
    }

    // Update database
    try {
        const stmt = db.prepare('UPDATE servers SET name = ?, type = ?, tautulli_url = ?, api_key_secret = ? WHERE id = ?');
        stmt.run(input.name, input.type, input.url, input.apiKey, id);
        clearServerCaches();

        res.json({ success: true, message: 'Server updated successfully' });
    } catch (error) {
        console.error('[Servers] Error updating server:', error);
        res.status(500).json({ error: 'Failed to update server' });
    }
});

/**
 * DELETE /api/servers/:id - Delete a server
 */
router.delete('/:id', (req, res) => {
    const { id } = req.params;

    try {
        const stmt = db.prepare('DELETE FROM servers WHERE id = ?');
        stmt.run(id);
        clearServerCaches();

        res.json({ success: true, message: 'Server deleted successfully' });
    } catch (error) {
        console.error('[Servers] Error deleting server:', error);
        res.status(500).json({ error: 'Failed to delete server' });
    }
});

/**
 * GET /api/servers/:id/status - Check a server's connection
 */
router.get('/:id/status', async (req, res) => {
    const { id } = req.params;
    try {
        const stmt = db.prepare('SELECT type, tautulli_url, api_key_secret FROM servers WHERE id = ?');
        const server = stmt.get(id) as PlexServer | undefined;

        if (!server) {
            return res.status(404).json({ error: 'Server not found' });
        }

        const online = await testConnection(server.type, server.tautulli_url, server.api_key_secret);
        res.json({ status: online ? 'online' : 'offline' });
    } catch (error) {
        res.json({ status: 'offline' });
    }
});


/**
 * Helper: Get servers with API keys (internal use only), optionally of one type.
 * Stats, analytics and users rely on Tautulli's history: pass 'tautulli' there.
 */
export function getAllServersWithKeys(type?: ServerType): PlexServer[] {
    if (type) {
        return db.prepare('SELECT * FROM servers WHERE type = ?').all(type) as PlexServer[];
    }
    return db.prepare('SELECT * FROM servers').all() as PlexServer[];
}

export default router;
