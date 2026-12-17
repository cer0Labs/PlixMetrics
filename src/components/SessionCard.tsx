import React from 'react';
import { useTranslation } from 'react-i18next';
import { ActiveSession } from '../types';
import { getImageProxyUrl } from '../api/client';

interface SessionCardProps {
    session: ActiveSession;
    onUserClick?: (username: string, serverId?: number | string) => void;
    hideBackground?: boolean;
}

export const SessionCard: React.FC<SessionCardProps> = ({ session, onUserClick: onUserClickProp, hideBackground }) => {
    const { t } = useTranslation();
    // User details come from Tautulli's history, which Jellyfin servers don't have.
    const onUserClick = session.server_type === 'jellyfin' ? undefined : onUserClickProp;
    // ... (rest of the code same until return)
    const getImageUrl = (path: string | undefined, serverId: number | string | undefined, w = 300) => {
        if (!path || !serverId) return '';
        return getImageProxyUrl(serverId, path, w);
    };

    const progress = session.duration ? (session.view_offset || 0) / session.duration * 100 : 0;
    const timeLeftMs = (session.duration || 0) - (session.view_offset || 0);
    const timeLeftMins = Math.ceil(timeLeftMs / 60000);

    const isLive = !!session.is_live;
    const isShow = !isLive && session.media_type === 'episode';
    const primaryTitle = isShow ? session.grandparent_title : session.title;
    const seasonInfo = isShow ? `S${session.parent_media_index} • E${session.media_index}` : '';

    // Live TV: the poster is the program's image, or the channel logo when the guide has none.
    const posterPath = isLive ? session.thumb : session.grandparent_thumb || session.thumb;
    const posterIsLogo = isLive && !!session.thumb && session.thumb === session.channel_thumb;
    // Channel next to the live badge; its name is left out when it is already the title.
    const channelLabel = isLive
        ? [session.channel_number, session.title === session.channel_name ? undefined : session.channel_name].filter(Boolean).join(' ')
        : '';

    const formatTimeLeft = (mins: number) => {
        if (!Number.isFinite(mins) || mins < 0) return '';
        if (mins >= 60) {
            const h = Math.floor(mins / 60);
            const m = mins % 60;
            return t('session.hoursMinutesLeft', { h, m });
        }
        return t('session.minutesLeft', { m: mins });
    };

    return (
        <div className={`relative h-[100px] w-full rounded-lg overflow-hidden group transition-all duration-300 ${hideBackground ? '' : 'bg-slate-800/60 shadow-lg border border-white/5 hover:bg-slate-800/80'}`}>
            {/* Background Art */}
            <div
                className={`absolute inset-0 bg-cover bg-center blur-sm pointer-events-none ${hideBackground ? 'opacity-40' : 'opacity-20'}`}
                style={{ backgroundImage: `url(${getImageUrl(session.art || session.thumb, session.server_id, 150)})` }}
            ></div>
            {!hideBackground && <div className="absolute inset-0 bg-gradient-to-r from-slate-900 via-slate-900/40 to-transparent pointer-events-none"></div>}

            {/* Content */}
            <div className="relative h-full flex items-center p-2 gap-3">
                {/* Device Badge (Top Right) - More compact */}
                <div className="absolute top-2 right-2 z-20 bg-black/60 backdrop-blur-sm px-1.5 py-0.5 rounded border border-white/5 flex items-center gap-1 scale-90 origin-top-right">
                    {session.stream_container_decision === 'transcode' && (
                        <svg className="w-2.5 h-2.5 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M13 10V3L4 14h7v7l9-11h-7z" />
                        </svg>
                    )}
                    <span className="text-[9px] text-slate-300 font-bold uppercase tracking-tighter">
                        {session.player}
                    </span>
                </div>

                {/* Poster - Full height, crisp */}
                <div className="h-full aspect-[2/3] rounded-md overflow-hidden shadow-md relative flex-shrink-0 bg-slate-900 ring-1 ring-white/10">
                    <img
                        src={getImageUrl(posterPath, session.server_id, 180)}
                        alt={session.title}
                        className={posterIsLogo ? 'h-full w-full object-contain p-1.5' : 'h-full w-full object-cover'}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                        loading="lazy"
                    />
                    {session.status === 'paused' && (
                        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            <svg className="w-6 h-6 text-white/80" fill="currentColor" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
                        </div>
                    )}
                </div>

                {/* Text Info - Very dense */}
                <div className="flex-1 min-w-0 flex flex-col h-full z-10 relative py-1">
                    {/* Level 1: Series Name / Movie Name */}
                    <h4 className="font-bold text-white text-[13px] leading-tight truncate pr-16" title={primaryTitle}>
                        {primaryTitle || 'Unknown'}
                    </h4>

                    {/* Level 2: S1 . E4 (if applicable) */}
                    {isShow && seasonInfo && (
                        <div className="text-[10px] text-amber-400 font-extrabold uppercase tracking-tighter mt-0.5">
                            {seasonInfo}
                        </div>
                    )}

                    {/* Level 2 (live TV): badge + channel */}
                    {isLive && (
                        <div className="text-[10px] font-extrabold uppercase tracking-tighter mt-0.5 flex items-center gap-1 min-w-0">
                            <span className="flex items-center gap-1 text-red-400 flex-shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
                                {t('session.live')}
                            </span>
                            {channelLabel && <span className="text-slate-400 truncate">· {channelLabel}</span>}
                        </div>
                    )}

                    {/* Level 3: Episode Title / Program subtitle / Year */}
                    <div className="text-[11px] text-slate-300 font-medium truncate mt-0.5 leading-tight">
                        {isShow ? session.title : isLive ? session.subtitle : session.year}
                    </div>

                    {/* Level 4: Server - User */}
                    <div className="text-[10px] text-slate-400 font-medium truncate mt-0.5 flex items-center gap-1">
                        <span className="text-indigo-400/80 font-bold">{session.server_name}</span>
                        <span className="opacity-40">•</span>
                        <span
                            onClick={(e) => {
                                e.stopPropagation();
                                onUserClick && onUserClick(session.user, session.server_id);
                            }}
                            className={`transition-colors ${onUserClick ? 'cursor-pointer hover:text-cyan-400 hover:underline hover:decoration-cyan-400/50' : ''}`}
                            title={onUserClick ? t('session.viewUserProfile') : undefined}
                        >
                            {session.user}
                        </span>
                    </div>

                    <div className="mt-auto flex justify-between items-end w-full">
                        <div className="text-[9px] text-slate-500 font-mono">
                            {((session.bandwidth || 0) / 1000).toFixed(1)} Mbps
                        </div>
                        <div className="text-[12px] text-white font-bold tracking-tight leading-none">
                            {session.duration ? formatTimeLeft(timeLeftMins) : ''}
                        </div>
                    </div>
                </div>
            </div>

            {/* Progress Bar - Thinner */}
            <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-slate-900/50">
                <div
                    className={`h-full ${session.status === 'paused' ? 'bg-amber-500' : isLive ? 'bg-red-500' : 'bg-emerald-500'} transition-all duration-1000`}
                    style={{ width: `${progress}%` }}
                ></div>
            </div>
        </div>
    );
};
