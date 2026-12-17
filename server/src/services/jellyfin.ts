import axios from 'axios';
import { PlexServer } from '../types.js';
import type { ServerActivity, ServerStream } from './activity.js';

/**
 * Jellyfin support is limited to live activity: Jellyfin keeps no play history
 * comparable to Tautulli's, so stats/analytics/users stay Tautulli-only.
 */

const TICKS_PER_MS = 10_000; // Jellyfin ticks are 100 ns
const REQUEST_TIMEOUT_MS = 5000;

/** Image paths the proxy may fetch from Jellyfin with the server's API key. */
const IMAGE_PATH_RE = /^\/Items\/[A-Za-z0-9-]+\/Images\/(Primary|Backdrop|Thumb)$/;

/** A live TV channel's DTO type ("TvChannel"; "LiveTvChannel" is the internal kind name). */
const LIVE_TV_CHANNEL_TYPES = new Set(['TvChannel', 'LiveTvChannel']);

/** How long to trust a guide lookup that found no airing program. */
const NO_PROGRAM_CACHE_MS = 60_000;

interface JellyfinProgram {
    Id: string;
    Name?: string;
    EpisodeTitle?: string;
    StartDate?: string;
    EndDate?: string;
    ChannelId?: string;
    ImageTags?: Record<string, string>;
}

interface JellyfinMediaStream {
    Type?: string;
    Index?: number;
    BitRate?: number;
    IsDefault?: boolean;
}

interface JellyfinItem {
    Id: string;
    Name?: string;
    Type?: string;
    RunTimeTicks?: number;
    ProductionYear?: number;
    SeriesName?: string;
    SeriesId?: string;
    SeriesPrimaryImageTag?: string;
    IndexNumber?: number;
    ParentIndexNumber?: number;
    ImageTags?: Record<string, string>;
    BackdropImageTags?: string[];
    ParentBackdropItemId?: string;
    ParentBackdropImageTags?: string[];
    AlbumId?: string;
    AlbumPrimaryImageTag?: string;
    AlbumArtist?: string;
    Artists?: string[];
    MediaStreams?: JellyfinMediaStream[];
    // Live TV channels
    ChannelNumber?: string;
    Number?: string;
    CurrentProgram?: JellyfinProgram;
}

interface JellyfinSession {
    Id: string;
    UserName?: string;
    Client?: string;
    DeviceName?: string;
    RemoteEndPoint?: string;
    NowPlayingItem?: JellyfinItem;
    PlayState?: {
        PositionTicks?: number;
        IsPaused?: boolean;
        PlayMethod?: 'DirectPlay' | 'DirectStream' | 'Transcode';
        AudioStreamIndex?: number;
    };
    TranscodingInfo?: {
        Bitrate?: number;
        Height?: number;
        IsVideoDirect?: boolean;
        IsAudioDirect?: boolean;
    };
}

interface JellyfinUser {
    Name?: string;
    Policy?: { IsDisabled?: boolean };
}

export function jellyfinAuthHeaders(apiKey: string): Record<string, string> {
    return { Authorization: `MediaBrowser Token="${apiKey}"` };
}

async function jellyfinGet<T>(baseUrl: string, apiKey: string, path: string, params?: Record<string, unknown>): Promise<T> {
    const response = await axios.get<T>(`${baseUrl}${path}`, {
        params,
        headers: jellyfinAuthHeaders(apiKey),
        timeout: REQUEST_TIMEOUT_MS
    });
    return response.data;
}

/**
 * Returns true if the URL answers as a Jellyfin server and accepts the API key,
 * false if the key is rejected. Throws if the server cannot be reached.
 */
export async function testJellyfinConnection(baseUrl: string, apiKey: string): Promise<boolean> {
    try {
        const info = await jellyfinGet<{ Id?: unknown }>(baseUrl, apiKey, '/System/Info');
        return typeof info?.Id === 'string' && info.Id.length > 0;
    } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        if (status === 401 || status === 403) return false;
        throw error;
    }
}

function imagePath(itemId: string | undefined, type: 'Primary' | 'Backdrop' | 'Thumb', tag: string | undefined): string | undefined {
    // Only reference images the server says exist; the tag also busts our disk cache when artwork changes.
    if (!itemId || !tag) return undefined;
    return `/Items/${itemId}/Images/${type}?tag=${encodeURIComponent(tag)}`;
}

function toMediaType(type: string | undefined): 'movie' | 'episode' | 'track' | undefined {
    switch (type) {
        case 'Movie': return 'movie';
        case 'Episode': return 'episode';
        case 'Audio': return 'track';
        default: return undefined;
    }
}

/** Tautulli-style decision: 'direct play' | 'copy' | 'transcode'. */
function streamDecision(session: JellyfinSession): string {
    switch (session.PlayState?.PlayMethod) {
        case 'Transcode': {
            const t = session.TranscodingInfo;
            // A "transcode" that copies both video and audio is only a remux.
            return t?.IsVideoDirect && t?.IsAudioDirect ? 'copy' : 'transcode';
        }
        case 'DirectStream': return 'copy';
        default: return 'direct play';
    }
}

/** Approximate stream bitrate in bits per second. */
function streamBitrate(session: JellyfinSession, item: JellyfinItem): number {
    const transcodeBitrate = session.TranscodingInfo?.Bitrate;
    if (transcodeBitrate) return transcodeBitrate;

    const streams = item.MediaStreams || [];
    const video = streams.find(s => s.Type === 'Video');
    const audios = streams.filter(s => s.Type === 'Audio');
    const audioIndex = session.PlayState?.AudioStreamIndex;
    const audio = audios.find(s => s.Index === audioIndex) || audios.find(s => s.IsDefault) || audios[0];
    return (video?.BitRate || 0) + (audio?.BitRate || 0);
}

function normalizeIp(ip: string | undefined): string | undefined {
    if (!ip) return undefined;
    // IPv4-mapped IPv6 (::ffff:1.2.3.4) is not understood by geoip-lite.
    return ip.replace(/^::ffff:/i, '');
}

type MediaFields = Pick<ServerStream['session'],
    'title' | 'thumb' | 'grandparent_thumb' | 'art' | 'grandparent_title' | 'parent_media_index' | 'media_index'
    | 'year' | 'duration' | 'view_offset' | 'media_type' | 'is_live' | 'channel_name' | 'channel_number'
    | 'channel_thumb' | 'subtitle'>;

function isLiveTvChannel(item: JellyfinItem): boolean {
    return !!item.Type && LIVE_TV_CHANNEL_TYPES.has(item.Type);
}

function sameId(a: string | undefined, b: string | undefined): boolean {
    const normalize = (id: string) => id.replace(/-/g, '').toLowerCase();
    return !!a && !!b && normalize(a) === normalize(b);
}

/** Start and end of a program in epoch ms, or null if the guide has no usable schedule. */
function programSchedule(program: JellyfinProgram | undefined): { start: number; end: number } | null {
    const start = program?.StartDate ? Date.parse(program.StartDate) : NaN;
    const end = program?.EndDate ? Date.parse(program.EndDate) : NaN;
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

function isAiring(program: JellyfinProgram | undefined, now: number): boolean {
    const schedule = programSchedule(program);
    return !!schedule && schedule.start <= now && now < schedule.end;
}

function libraryItemFields(session: JellyfinSession, item: JellyfinItem): MediaFields {
    const isEpisode = item.Type === 'Episode';
    const isTrack = item.Type === 'Audio';
    const artist = item.AlbumArtist || item.Artists?.[0];
    const grandparentTitle = isEpisode ? item.SeriesName : isTrack ? artist : undefined;
    const albumThumb = isTrack ? imagePath(item.AlbumId, 'Primary', item.AlbumPrimaryImageTag) : undefined;

    return {
        // Matches Tautulli's full_title ("Show - Episode", "Artist - Track").
        title: grandparentTitle ? `${grandparentTitle} - ${item.Name || ''}` : item.Name || '',
        thumb: imagePath(item.Id, 'Primary', item.ImageTags?.Primary) || albumThumb,
        grandparent_thumb: isEpisode
            ? imagePath(item.SeriesId, 'Primary', item.SeriesPrimaryImageTag)
            : albumThumb,
        art: imagePath(item.Id, 'Backdrop', item.BackdropImageTags?.[0])
            || imagePath(item.ParentBackdropItemId, 'Backdrop', item.ParentBackdropImageTags?.[0]),
        grandparent_title: grandparentTitle,
        parent_media_index: item.ParentIndexNumber?.toString(),
        media_index: item.IndexNumber?.toString(),
        year: item.ProductionYear?.toString(),
        duration: item.RunTimeTicks ? Math.round(item.RunTimeTicks / TICKS_PER_MS) : 0,
        view_offset: session.PlayState?.PositionTicks ? Math.round(session.PlayState.PositionTicks / TICKS_PER_MS) : 0,
        media_type: toMediaType(item.Type)
    };
}

function liveTvFields(channel: JellyfinItem, program: JellyfinProgram | undefined, now: number): MediaFields {
    const schedule = programSchedule(program);
    const duration = schedule ? schedule.end - schedule.start : 0;
    const channelLogo = imagePath(channel.Id, 'Primary', channel.ImageTags?.Primary);
    const programImage = program
        ? imagePath(program.Id, 'Primary', program.ImageTags?.Primary) || imagePath(program.Id, 'Thumb', program.ImageTags?.Thumb)
        : undefined;

    return {
        is_live: true,
        channel_name: channel.Name,
        channel_number: channel.ChannelNumber || channel.Number,
        channel_thumb: channelLogo,
        title: program?.Name || channel.Name || '',
        subtitle: program?.EpisodeTitle,
        thumb: programImage || channelLogo,
        // A live stream has no position in a file: progress is how far the airing program has got.
        duration,
        view_offset: schedule ? Math.min(Math.max(now - schedule.start, 0), duration) : 0
    };
}

function mapSession(session: JellyfinSession, item: JellyfinItem, program: JellyfinProgram | undefined, now: number): ServerStream {
    const bitrate = streamBitrate(session, item);
    const decision = streamDecision(session);
    const transcodeHeight = session.TranscodingInfo?.Height;
    const media = isLiveTvChannel(item) ? liveTvFields(item, program, now) : libraryItemFields(session, item);

    return {
        key: session.Id,
        is_transcode: decision === 'transcode',
        session: {
            ...media,
            user: session.UserName || '',
            player: session.DeviceName || session.Client || '',
            status: session.PlayState?.IsPaused ? 'paused' : 'playing',
            ip_address: normalizeIp(session.RemoteEndPoint),
            bandwidth: Math.round(bitrate / 1000), // kbps, like Tautulli
            quality_profile: decision === 'transcode'
                ? `${(bitrate / 1_000_000).toFixed(1)} Mbps${transcodeHeight ? ` ${transcodeHeight}p` : ''}`
                : 'Original',
            stream_container_decision: decision,
            progress_percent: media.duration ? Math.round(((media.view_offset || 0) / media.duration) * 100) : 0
        }
    };
}

/** Airing program per `${serverId}:${channelId}`, kept until the program ends. */
const airingProgramCache = new Map<string, { program: JellyfinProgram | undefined; expires: number }>();

/**
 * The program airing now on each channel. Asks the guide only for channels not cached:
 * a session's NowPlayingItem.CurrentProgram is captured when playback starts and is not
 * refreshed when the next program begins.
 */
async function fetchAiringPrograms(server: PlexServer, channelIds: string[], now: number): Promise<Map<string, JellyfinProgram | undefined>> {
    const result = new Map<string, JellyfinProgram | undefined>();
    const missing: string[] = [];

    for (const channelId of channelIds) {
        const cached = airingProgramCache.get(`${server.id}:${channelId}`);
        if (cached && now < cached.expires) {
            result.set(channelId, cached.program);
        } else {
            missing.push(channelId);
        }
    }
    if (missing.length === 0) return result;

    try {
        const response = await jellyfinGet<{ Items?: JellyfinProgram[] }>(
            server.tautulli_url,
            server.api_key_secret,
            '/LiveTv/Programs',
            { channelIds: missing.join(','), isAiring: true, enableImages: true, enableUserData: false }
        );
        const programs = Array.isArray(response?.Items) ? response.Items : [];

        for (const channelId of missing) {
            const program = programs.find(p => sameId(p.ChannelId, channelId) && isAiring(p, now));
            const schedule = programSchedule(program);
            airingProgramCache.set(`${server.id}:${channelId}`, {
                program,
                expires: schedule ? schedule.end : now + NO_PROGRAM_CACHE_MS
            });
            result.set(channelId, program);
        }
    } catch (error) {
        // Without the guide the session still shows, as the channel alone.
        console.warn(`[Jellyfin] Could not read the live TV guide of ${server.name}:`, (error as Error).message);
    }

    return result;
}

export async function fetchJellyfinActivity(server: PlexServer): Promise<ServerActivity> {
    // Same window the Jellyfin dashboard uses; idle sessions have no NowPlayingItem anyway.
    const sessions = await jellyfinGet<JellyfinSession[]>(
        server.tautulli_url,
        server.api_key_secret,
        '/Sessions',
        { activeWithinSeconds: 960 }
    );

    const now = Date.now();
    const playing = (Array.isArray(sessions) ? sessions : []).filter(s => s.NowPlayingItem);

    // Live TV channels whose program snapshot is missing or already over
    const staleChannelIds = [...new Set(
        playing
            .map(s => s.NowPlayingItem as JellyfinItem)
            .filter(item => isLiveTvChannel(item) && !isAiring(item.CurrentProgram, now))
            .map(item => item.Id)
    )];
    const airingPrograms = await fetchAiringPrograms(server, staleChannelIds, now);

    const streams = playing.map(session => {
        const item = session.NowPlayingItem as JellyfinItem;
        const program = isLiveTvChannel(item)
            ? (isAiring(item.CurrentProgram, now) ? item.CurrentProgram : airingPrograms.get(item.Id))
            : undefined;
        return mapSession(session, item, program, now);
    });

    return { stream_count: streams.length, streams };
}

export async function fetchJellyfinUserNames(server: PlexServer): Promise<string[]> {
    const users = await jellyfinGet<JellyfinUser[]>(server.tautulli_url, server.api_key_secret, '/Users');
    if (!Array.isArray(users)) return [];
    return users
        .filter(u => u.Name && !u.Policy?.IsDisabled)
        .map(u => u.Name as string);
}

/**
 * Builds the upstream URL for an image path produced by mapSession, or null if
 * the path is not a Jellyfin item image (the API key must not reach other endpoints).
 */
export function buildJellyfinImageUrl(baseUrl: string, img: string, width?: number, height?: number): string | null {
    const placeholderOrigin = 'http://jellyfin.invalid';
    let parsed: URL;
    try {
        parsed = new URL(img, placeholderOrigin);
    } catch {
        return null;
    }
    if (parsed.origin !== placeholderOrigin || !IMAGE_PATH_RE.test(parsed.pathname)) {
        return null;
    }

    const params = new URLSearchParams();
    const tag = parsed.searchParams.get('tag');
    if (tag) params.set('tag', tag);
    if (width) params.set('maxWidth', String(width));
    if (height) params.set('maxHeight', String(height));
    params.set('quality', '90');
    params.set('format', 'Jpg');

    return `${baseUrl}${parsed.pathname}?${params.toString()}`;
}
