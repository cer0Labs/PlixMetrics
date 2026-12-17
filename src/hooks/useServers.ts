import { useState, useEffect, useMemo } from 'react';
import i18n from '../i18n';
import { serversApi } from '../api/client';
import { PlexServer, isTautulliServer } from '../types';

export const useServers = () => {
    const [servers, setServers] = useState<PlexServer[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchServers = async () => {
        try {
            setLoading(true);
            const response = await serversApi.list();
            setServers(response.data);
            setError(null);
        } catch (err: any) {
            console.error("Error fetching servers:", err);
            setError(i18n.t('hooks.failedToLoadServers'));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchServers();
    }, []);

    const removeServer = async (serverId: number) => {
        try {
            await serversApi.delete(serverId);
            // Refresh list after deletion
            await fetchServers();
        } catch (err: any) {
            console.error("Error removing server:", err);
            throw err;
        }
    };

    return { servers, loading, error, removeServer, refetch: fetchServers };
};

/**
 * Servers that have Tautulli history, for stats, analytics and users.
 * liveOnlyCount counts the servers left out (Jellyfin), which only report live sessions.
 */
export const useTautulliServers = () => {
    const { servers: allServers, ...rest } = useServers();
    const servers = useMemo(() => allServers.filter(isTautulliServer), [allServers]);
    return { ...rest, servers, liveOnlyCount: allServers.length - servers.length };
};
