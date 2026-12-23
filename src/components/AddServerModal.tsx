import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { serversApi } from '../api/client';
import { PlexServer, ServerType } from '../types';
import { useToast } from '../context/ToastContext';

const SERVER_TYPE_OPTIONS: Array<{ value: ServerType; labelKey: string }> = [
    { value: 'tautulli', labelKey: 'serverModal.typeTautulli' },
    { value: 'jellyfin', labelKey: 'serverModal.typeJellyfin' }
];

interface AddServerModalProps {
    onClose: () => void;
    onSuccess: () => void;
    serverToEdit?: PlexServer;
}

export const AddServerModal: React.FC<AddServerModalProps> = ({ onClose, onSuccess, serverToEdit }) => {
    const { addToast } = useToast();
    const { t } = useTranslation();
    const [type, setType] = useState<ServerType>('tautulli');
    const [name, setName] = useState('');
    const [url, setUrl] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [loading, setLoading] = useState(false);
    // const [error, setError] = useState<string | null>(null); // Replaced by Toast
    const isJellyfin = type === 'jellyfin';

    useEffect(() => {
        if (serverToEdit) {
            setType(serverToEdit.type ?? 'tautulli');
            setName(serverToEdit.name);
            setUrl(serverToEdit.tautulli_url);
            setApiKey(''); // The API never returns the saved key
        }
    }, [serverToEdit]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        // setError(null);

        try {
            if (serverToEdit) {
                await serversApi.update(serverToEdit.id, { name, type, tautulli_url: url, api_key: apiKey });
                addToast(t('serverModal.serverUpdated', { name }), 'success');
            } else {
                await serversApi.add({ name, type, tautulli_url: url, api_key: apiKey });
                addToast(t('serverModal.serverAdded', { name }), 'success');
            }
            onSuccess();
            onClose();
        } catch (err: any) {
            console.error("Error saving server:", err);
            const msg = err.response?.data?.error || err.message || t('serverModal.failedToSave');
            // setError(msg);
            addToast(msg, 'error');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl">
                <h2 className="text-xl font-bold text-slate-50 mb-4">{serverToEdit ? t('serverModal.editServer') : t('serverModal.addServer')}</h2>



                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-sm font-medium text-slate-400 mb-1">{t('serverModal.serverType')}</label>
                        <div className="grid grid-cols-2 gap-2">
                            {SERVER_TYPE_OPTIONS.map(option => {
                                const selected = type === option.value;
                                return (
                                    <button
                                        key={option.value}
                                        type="button"
                                        onClick={() => setType(option.value)}
                                        // The type identifies the server; to switch it, remove the server and add it again.
                                        disabled={!!serverToEdit}
                                        aria-pressed={selected}
                                        className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors disabled:cursor-not-allowed ${selected
                                            ? 'bg-cyan-500/10 border-cyan-500 text-cyan-300'
                                            : 'bg-slate-900/50 border-slate-700 text-slate-400 enabled:hover:text-slate-200 enabled:hover:border-slate-600 disabled:opacity-40'
                                            }`}
                                    >
                                        {t(option.labelKey)}
                                    </button>
                                );
                            })}
                        </div>
                        {isJellyfin && <p className="text-xs text-amber-400/80 mt-1">{t('serverModal.jellyfinLiveOnly')}</p>}
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-400 mb-1">{t('serverModal.serverName')}</label>
                        <input
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
                            placeholder={t('serverModal.serverNamePlaceholder')}
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-400 mb-1">{isJellyfin ? t('serverModal.jellyfinUrl') : t('serverModal.tautulliUrl')}</label>
                        <input
                            type="url"
                            required
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
                            placeholder={isJellyfin ? t('serverModal.jellyfinUrlPlaceholder') : t('serverModal.tautulliUrlPlaceholder')}
                        />
                        <p className="text-xs text-slate-500 mt-1">{t('serverModal.mustBeReachable')}</p>
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-400 mb-1">{t('serverModal.apiKey')}</label>
                        <input
                            type="text"
                            required={!serverToEdit}
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-mono"
                            placeholder={serverToEdit ? '••••••••' : t('serverModal.apiKeyPlaceholder')}
                        />
                        {serverToEdit && <p className="text-xs text-slate-500 mt-1">{t('serverModal.apiKeyKeepHint')}</p>}
                        {isJellyfin && <p className="text-xs text-slate-500 mt-1">{t('serverModal.jellyfinApiKeyHint')}</p>}
                    </div>

                    <div className="flex justify-end gap-3 mt-6">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-600 text-white font-medium transition-colors disabled:opacity-50"
                        >
                            {loading ? (serverToEdit ? t('serverModal.updating') : t('serverModal.verifyingAdding')) : (serverToEdit ? t('serverModal.updateServer') : t('serverModal.addServerButton'))}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};
