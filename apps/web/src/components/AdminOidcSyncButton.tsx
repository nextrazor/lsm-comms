import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";

export function AdminOidcSyncButton(props: {
  token: string;
  onSynced: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { token, onSynced, onError } = props;
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getAuthProviders()
      .then((res) => {
        if (active) setOidcEnabled(Boolean(res.oidc));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!oidcEnabled) return null;

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await api.syncOidcDirectory(token);
      onSynced(
        `Каталог SSO синхронизирован: обработано ${res.synced} (новых: ${res.created}, обновлено: ${res.updated}, отключено: ${res.deactivated})`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка синхронизации каталога SSO");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <button
      type="button"
      data-testid="admin-oidc-sync-btn"
      disabled={syncing}
      onClick={() => void handleSync()}
      className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20 disabled:opacity-50 transition"
    >
      <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
      {syncing ? "Синхронизация SSO…" : "Синхронизировать SSO"}
    </button>
  );
}
