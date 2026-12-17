export type ServerType = 'tautulli' | 'jellyfin';

export interface PlexServer {
    id: number;
    name: string;
    type?: ServerType;
    /** Base URL: Tautulli for 'tautulli' servers, Jellyfin itself for 'jellyfin' ones. */
    tautulli_url: string;
    api_key_secret?: string;
    created_at?: any;
}

/** Stats, analytics and users come from Tautulli's history; Jellyfin servers only report live sessions. */
export const isTautulliServer = (server: PlexServer): boolean => (server.type ?? 'tautulli') === 'tautulli';

export interface ActiveSession {
    session_id: string;
    title: string;
    user: string;
    player: string;
    status: 'playing' | 'paused' | 'buffering';
    ip_address: string;
    latitude?: number;
    longitude?: number;
    bandwidth?: number;
    quality_profile?: string;
    stream_container_decision?: string;
    server_name?: string;
    server_id?: number;
    server_type?: ServerType;
    thumb?: string;
    grandparent_thumb?: string;
    art?: string;
    grandparent_title?: string;
    parent_media_index?: string;
    media_index?: string;
    year?: string;
    duration?: number;
    view_offset?: number;
    progress_percent?: number;
    media_type?: 'movie' | 'episode' | 'track';
    /** Live TV: title is the airing program (or the channel), duration/view_offset follow the program's schedule. */
    is_live?: boolean;
    channel_name?: string;
    channel_number?: string;
    /** Channel logo image path. */
    channel_thumb?: string;
    /** Secondary title, e.g. the episode title of a live TV program. */
    subtitle?: string;
}

export interface NetworkStatus {
    total_bandwidth: number;
    total_stream_count: number;
    total_users?: number;
    total_libraries_size?: number;
    total_transcodes?: number;
    active_sessions: ActiveSession[];
    offline_servers_count?: number;
    total_servers_count?: number;
}

export interface UserTableItem {
    user_id: number;
    username: string;
    friendly_name: string;
    thumb?: string;
    email: string;
    last_seen: number;
    ip_address: string;
    platform: string;
    player: string;
    last_played: string;
    total_plays: number;
    total_duration: number;
    server_id?: number;
    server_name?: string;
}

export interface HourlyActivityItem {
    hour: number;
    plays: number;
}

export interface DevicePreferenceItem {
    name: string;
    value: number; // percentage or count
}

export interface PlaybackHealthItem {
    name: string; // Direct Play, Transcode, etc.
    value: number;
    color?: string; // Optional
}

export interface LibraryQualityItem {
    name: string; // Movie, TV Show
    '4K': number;
    '1080p': number;
    '720p': number;
    'SD': number;
}

export interface GenrePopularityItem {
    subject: string;
    A: number;
    fullMark: number;
}

export interface AnalyticsResponse {
    hourly_activity: HourlyActivityItem[];
    device_preferences: DevicePreferenceItem[];
    playback_health: PlaybackHealthItem[];
    library_quality: LibraryQualityItem[];
    genre_popularity: GenrePopularityItem[];
}
