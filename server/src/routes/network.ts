import { Router } from 'express';
import axios from 'axios';
import { getAllServersWithKeys } from './servers.js';
import { ActiveSession, NetworkStatus, PlexServer } from '../types.js';
import { batchGeoLookup, lookupIp, saveGeoCache } from '../services/geoip.js';
import { metadataCache, META_CACHE_DURATION_MS } from '../services/cache.js';
import { fetchServerActivity, ServerActivity } from '../services/activity.js';
import { fetchJellyfinUserNames } from '../services/jellyfin.js';

const router = Router();

interface ServerSummary {
    plays_24h: number;
    users: string[];
}

interface ServerActivityResult {
    server: PlexServer;
    activity: ServerActivity;
}

async function fetchTautulliSummary(server: PlexServer): Promise<ServerSummary> {
    const [hRes, uRes] = await Promise.all([
        axios.get(`${server.tautulli_url}/api/v2`, {
            params: { apikey: server.api_key_secret, cmd: 'get_home_stats' },
            timeout: 5000
        }),
        axios.get(`${server.tautulli_url}/api/v2`, {
            params: { apikey: server.api_key_secret, cmd: 'get_users' },
            timeout: 5000
        })
    ]);
    const homeStats = hRes.data.response.data;
    const usersData = uRes.data.response.data;

    // Extract plays in 24h
    let plays24h = 0;
    if (Array.isArray(homeStats)) {
        const activityStat = homeStats.find((s: any) => s.stat_id === 'latest_statistics');
        if (activityStat && activityStat.rows) {
            const dayRow = activityStat.rows.find((r: any) => r.is_total && r.range === 'day');
            if (dayRow) plays24h = parseInt(dayRow.count || '0', 10);
        }
    }

    // Extract unique users
    const users = new Set<string>();
    if (Array.isArray(usersData)) {
        usersData.forEach((u: any) => {
            if (u.username && u.username !== 'Local' && u.username !== 'None') {
                users.add(u.username);
            }
        });
    }

    return { plays_24h: plays24h, users: Array.from(users) };
}

async function fetchJellyfinSummary(server: PlexServer): Promise<ServerSummary> {
    // Jellyfin keeps no play history, so plays in the last 24h are unknown.
    return { plays_24h: 0, users: await fetchJellyfinUserNames(server) };
}

/**
 * Plays in the last 24h and known users of a server, cached for META_CACHE_DURATION_MS.
 */
async function fetchServerSummary(server: PlexServer): Promise<ServerSummary> {
    const cacheKey = `server-${server.id}`;
    const cached = metadataCache.get(cacheKey);
    const now = Date.now();

    if (cached && (now - cached.timestamp < META_CACHE_DURATION_MS)) {
        return cached.stats as ServerSummary;
    }

    const summary = server.type === 'jellyfin'
        ? await fetchJellyfinSummary(server)
        : await fetchTautulliSummary(server);
    metadataCache.set(cacheKey, { timestamp: now, stats: summary });
    return summary;
}

/**
 * Turns the streams of every online server into ActiveSessions, geolocating their IPs.
 */
async function toActiveSessions(results: ServerActivityResult[]): Promise<ActiveSession[]> {
    const ipsToLookup: string[] = [];
    for (const { activity } of results) {
        for (const { session } of activity.streams) {
            if ((!session.latitude || !session.longitude) && session.ip_address) {
                ipsToLookup.push(session.ip_address);
            }
        }
    }

    // Batch geo lookup
    const geoCache = await batchGeoLookup([...new Set(ipsToLookup)]);
    const allSessions: ActiveSession[] = [];
    const newGeoCache: Array<{ ip: string; lat: number; lon: number; city?: string; country?: string }> = [];

    for (const { server, activity } of results) {
        for (const { key, session } of activity.streams) {
            let lat = session.latitude;
            let lon = session.longitude;
            const ip = session.ip_address;

            if ((!lat || !lon) && ip && geoCache.has(ip)) {
                const cached = geoCache.get(ip)!;
                lat = cached.lat;
                lon = cached.lon;
            }

            if ((!lat || !lon) && ip) {
                const geo = lookupIp(ip);
                if (geo) {
                    lat = geo.lat;
                    lon = geo.lon;
                    newGeoCache.push({ ip, lat, lon, city: geo.city, country: geo.country });
                }
            }

            allSessions.push({
                ...session,
                session_id: `${server.id}-${key}`,
                latitude: lat,
                longitude: lon,
                server_name: server.name,
                server_id: server.id,
                server_type: server.type
            });
        }
    }

    // Save new geo cache entries
    if (newGeoCache.length > 0) {
        saveGeoCache(newGeoCache);
    }

    return allSessions;
}

/**
 * GET /api/network/status - Full network status (polled less frequently)
 */
router.get('/status', async (req, res) => {
    try {
        const servers = getAllServersWithKeys();

        if (servers.length === 0) {
            return res.json({
                total_bandwidth: 0,
                total_stream_count: 0,
                total_transcodes: 0,
                total_users: 0,
                total_libraries_size: 0,
                active_sessions: []
            });
        }

        // Fetch data from all servers
        const results = await Promise.allSettled(
            servers.map(async (server) => {
                try {
                    // Activity is always fresh; the summary is cached
                    const activity = await fetchServerActivity(server);
                    if (!activity) return null;

                    const summary = await fetchServerSummary(server);
                    return { server, activity, summary };
                } catch (error) {
                    console.error(`[Network] Failed to fetch ${server.name}:`, error);
                    return null;
                }
            })
        );

        // Process results
        let totalBandwidth = 0;
        let totalStreamCount = 0;
        let totalTranscodes = 0;
        let totalPlays24h = 0;
        let offlineServers = 0;
        const globalUniqueUsers = new Set<string>();
        const onlineServers: ServerActivityResult[] = [];

        for (const result of results) {
            if (result.status === 'fulfilled' && result.value) {
                const { server, activity, summary } = result.value;
                onlineServers.push({ server, activity });
                totalStreamCount += activity.stream_count;
                totalPlays24h += summary.plays_24h;
                summary.users.forEach((u) => globalUniqueUsers.add(u));

                for (const stream of activity.streams) {
                    if (stream.is_transcode) totalTranscodes++;
                    totalBandwidth += stream.session.bandwidth || 0;
                }
            } else {
                offlineServers++;
            }
        }

        const allSessions = await toActiveSessions(onlineServers);

        const response: NetworkStatus = {
            total_bandwidth: totalBandwidth,
            total_stream_count: totalStreamCount,
            total_transcodes: totalTranscodes,
            total_users: globalUniqueUsers.size,
            total_libraries_size: totalPlays24h,
            active_sessions: allSessions,
            offline_servers_count: offlineServers,
            total_servers_count: servers.length
        };

        res.json(response);
    } catch (error) {
        console.error('[Network] Critical error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

/**
 * GET /api/network/sessions - Active sessions only (polled frequently)
 */
router.get('/sessions', async (req, res) => {
    try {
        const servers = getAllServersWithKeys();

        if (servers.length === 0) {
            return res.json({ active_sessions: [], total_stream_count: 0, total_bandwidth: 0 });
        }

        // Fetch ONLY activity (no stats/users)
        const results = await Promise.allSettled(
            servers.map(async (server) => {
                try {
                    const activity = await fetchServerActivity(server);
                    return activity ? { server, activity } : null;
                } catch (error) {
                    console.error(`[Sessions] Failed to fetch ${server.name}:`, error);
                    return null;
                }
            })
        );

        let totalBandwidth = 0;
        let totalStreamCount = 0;
        let offlineServers = 0;
        const onlineServers: ServerActivityResult[] = [];

        for (const result of results) {
            if (result.status === 'fulfilled' && result.value) {
                const { activity } = result.value;
                onlineServers.push(result.value);
                totalStreamCount += activity.stream_count;
                for (const stream of activity.streams) {
                    totalBandwidth += stream.session.bandwidth || 0;
                }
            } else {
                offlineServers++;
            }
        }

        const allSessions = await toActiveSessions(onlineServers);

        res.json({
            active_sessions: allSessions,
            total_stream_count: totalStreamCount,
            total_bandwidth: totalBandwidth,
            offline_servers_count: offlineServers,
            total_servers_count: servers.length
        });
    } catch (error) {
        console.error('[Sessions] Critical error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

export default router;
