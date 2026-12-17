import axios from 'axios';
import { ActiveSession, PlexServer } from '../types.js';
import { fetchJellyfinActivity } from './jellyfin.js';

/** One live stream as reported by a server, before server and geo info are attached. */
export interface ServerStream {
    /** Unique per stream within its server. */
    key: string;
    is_transcode: boolean;
    session: Omit<ActiveSession, 'session_id' | 'server_name' | 'server_id' | 'server_type'>;
}

export interface ServerActivity {
    stream_count: number;
    streams: ServerStream[];
}

// Tautulli sometimes reports absurd bandwidth values; treat them as unknown.
const MAX_SANE_BANDWIDTH_KBPS = 10_000_000;

function mapTautulliSession(session: any, idx: number): ServerStream {
    let bandwidth = parseInt(session.bandwidth || '0', 10);
    if (bandwidth >= MAX_SANE_BANDWIDTH_KBPS) bandwidth = 0;

    return {
        // session_key is unique per active stream; session_id is empty for direct play
        // streams, so falling back to it alone caused colliding React keys (and dropped cards).
        key: String(session.session_key || session.session_id || idx),
        is_transcode: session.stream_container_decision === 'transcode' || session.transcode_decision === 'transcode',
        session: {
            title: session.full_title || session.title,
            user: session.user || session.username,
            player: session.player,
            status: session.state,
            ip_address: session.ip_address_public || session.ip_address,
            latitude: session.latitude ? parseFloat(session.latitude) : undefined,
            longitude: session.longitude ? parseFloat(session.longitude) : undefined,
            bandwidth,
            quality_profile: session.quality_profile,
            stream_container_decision: session.stream_container_decision,
            thumb: session.thumb,
            grandparent_thumb: session.grandparent_thumb,
            art: session.art,
            grandparent_title: session.grandparent_title,
            parent_media_index: session.parent_media_index,
            media_index: session.media_index,
            year: session.year,
            duration: parseInt(session.duration || '0', 10),
            view_offset: parseInt(session.view_offset || '0', 10),
            progress_percent: parseInt(session.progress_percent || '0', 10),
            media_type: session.media_type
        }
    };
}

async function fetchTautulliActivity(server: PlexServer): Promise<ServerActivity | null> {
    const response = await axios.get(`${server.tautulli_url}/api/v2`, {
        params: { apikey: server.api_key_secret, cmd: 'get_activity' },
        timeout: 5000
    });

    if (response.data.response.result !== 'success') return null;

    const data = response.data.response.data;
    const sessions: any[] = Array.isArray(data.sessions) ? data.sessions : [];

    return {
        stream_count: parseInt(data.stream_count || '0', 10),
        streams: sessions.map(mapTautulliSession)
    };
}

/**
 * Live activity of one server, whatever its type. Resolves to null if the server
 * answered but reported a failure; throws if it could not be reached.
 */
export function fetchServerActivity(server: PlexServer): Promise<ServerActivity | null> {
    return server.type === 'jellyfin'
        ? fetchJellyfinActivity(server)
        : fetchTautulliActivity(server);
}
