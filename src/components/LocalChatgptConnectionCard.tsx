'use client';

import { validLocalStatus } from '@/features/ai-session/ai-session-store';
import React, { useCallback, useEffect, useState } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';

interface SiwcAccount {
  readonly accountRef: string;
  readonly connectedPreviously: boolean;
  readonly lastValidatedAt: string;
}

interface SiwcModel {
  readonly id: string;
  readonly displayName: string;
}

interface SiwcStatus {
  readonly ok: boolean;
  readonly localRuntimeEnabled: boolean;
  readonly localUsePathAvailable: boolean;
  readonly eligibilityNotice: string | null;
  readonly accounts: readonly SiwcAccount[];
  readonly connection: {
    readonly authenticated: boolean;
    readonly planUsageEnabled: boolean;
    readonly accountRef: string | null;
    readonly credentialEpoch: number;
    readonly accessTokenExpiresAt: string | null;
    readonly accessTokenFresh: boolean;
    readonly models: readonly SiwcModel[];
    readonly modelsFetchedAt: string | null;
    readonly selectedModelId: string | null;
    readonly lastSuccessfulTestIso: string | null;
  };
}

function chooseModel(models: readonly SiwcModel[], current: string, tested?: string | null): string {
  if (models.some((model) => model.id === current)) return current;
  if (tested && models.some((model) => model.id === tested)) return tested;
  return models[0]?.id ?? '';
}

const LOCAL_HEADER = { 'x-termforge-local-model-request': '1' };

export function LocalChatgptConnectionCard() {
  const { locale } = useUiLocale();
  const { refreshProviderStatus } = useAiSession();
  const tr = locale === 'tr';
  const [status, setStatus] = useState<SiwcStatus | null>(null);
  const [accountRef, setAccountRef] = useState('');
  const [modelId, setModelId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const currentCheck = React.useRef<AbortController | null>(null);
  const refresh = useCallback(async (callback?: string | null) => {
    currentCheck.current?.abort();
    const controller = new AbortController();
    currentCheck.current = controller;
    const deadline = setTimeout(() => controller.abort(), 15_000);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/ai-auth/chatgpt/status', {
        method: 'GET',
        signal: controller.signal,
        headers: LOCAL_HEADER,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await response.json() as SiwcStatus & { message?: string };
      if (controller !== currentCheck.current) return;
      if (!response.ok || data?.ok !== true || !validLocalStatus(data.connection) ||
          !Array.isArray(data.connection.models) || typeof data.localRuntimeEnabled !== 'boolean' ||
          typeof data.localUsePathAvailable !== 'boolean' ||
          (data.eligibilityNotice != null && typeof data.eligibilityNotice !== 'string') ||
          !Array.isArray(data.accounts) || !data.accounts.every(account =>
            typeof account?.accountRef === 'string' && typeof account.lastValidatedAt === 'string')) {
        throw new Error('Invalid connection status');
      }
      setStatus(data);
      setAccountRef((current) => data.accounts.some((account) => account.accountRef === current)
        ? current : data.connection.accountRef ?? '');
      setModelId((current) => chooseModel(data.connection.models, current, data.connection.selectedModelId));
      if (data.connection.authenticated && (callback === 'connected' || callback === 'permission-needed')) {
        setMessage(data.connection.planUsageEnabled
          ? (tr ? 'ChatGPT hesabı bağlandı.' : 'ChatGPT account connected.')
          : (tr ? 'Oturum açıldı ancak ChatGPT plan izni verilmedi.' : 'Signed in without ChatGPT plan permission.'));
      }
      return data.connection;
    } catch {
      if (controller !== currentCheck.current) return;
      setStatus(null);
      setAccountRef('');
      setModelId('');
      setMessage('');
      setError(tr ? 'Yerel bağlantı durumu alınamadı. Durumu yenileyin.' : 'Local connection status is unavailable. Refresh status to retry.');
    } finally {
      clearTimeout(deadline);
      if (controller === currentCheck.current) setBusy(false);
    }
  }, [tr]);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search).get('chatgpt');
    setMessage('');
    void refresh(query);
    if (query === 'cancelled') setMessage(tr ? 'Giriş iptal edildi.' : 'Sign-in was cancelled.');
    else if (query === 'failed' || query === 'expired' || query === 'unavailable') setError(tr ? 'ChatGPT bağlantısı tamamlanamadı. Durumu yenileyip tekrar deneyin.' : 'ChatGPT connection did not complete. Refresh status and try again.');
    return () => {
      currentCheck.current?.abort();
      currentCheck.current = null;
    };
  }, [refresh, tr]);

  // The card and review panels read separate snapshots. Recheck both after
  // a failed operation because token refresh can also end the local session.
  const refreshConnection = () => {
    setMessage('');
    void refreshProviderStatus();
    return refresh();
  };

  const beginSignIn = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      let response = await fetch('/api/ai-auth/chatgpt/start', {
        method: 'POST',
        headers: { ...LOCAL_HEADER, 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ accountRef: accountRef || null }),
      });
      let data = await response.json() as {
        ok?: boolean;
        authorizationUrl?: string;
        errorCode?: string;
        canForceRestart?: boolean;
        message?: string;
      };
      if (response.status === 409 && data.errorCode === 'SIGN_IN_ALREADY_IN_PROGRESS' && data.canForceRestart) {
        response = await fetch('/api/ai-auth/chatgpt/start', {
          method: 'POST',
          headers: { ...LOCAL_HEADER, 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify({ accountRef: accountRef || null, forceRestart: true }),
        });
        data = await response.json() as {
          ok?: boolean;
          authorizationUrl?: string;
          errorCode?: string;
          canForceRestart?: boolean;
          message?: string;
        };
      }
      if (!response.ok || !data.ok || !data.authorizationUrl) throw new Error(data.message || 'ChatGPT sign-in could not start.');
      window.location.assign(data.authorizationUrl);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'ChatGPT sign-in could not start.');
      setBusy(false);
    }
  };

  const refreshModels = async () => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await fetch('/api/ai-auth/chatgpt/models', {
        method: 'POST',
        headers: LOCAL_HEADER,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await response.json() as { ok?: boolean; models?: readonly SiwcModel[]; message?: string };
      if (!response.ok || data.ok !== true || !Array.isArray(data.models) ||
          !data.models.every(model => typeof model?.id === 'string' && typeof model.displayName === 'string')) throw new Error(data.message || 'ChatGPT model list could not be refreshed.');
      const models = data.models;
      setStatus((current) => {
        if (!current) return current;
        const connection = current.connection;
        const retained = models.some((model) => model.id === connection.selectedModelId);
        return { ...current, connection: {
          ...connection, models, modelsFetchedAt: new Date().toISOString(),
          selectedModelId: retained ? connection.selectedModelId : null,
          lastSuccessfulTestIso: retained ? connection.lastSuccessfulTestIso : null,
        } };
      });
      setModelId((current) => chooseModel(models, current));
      if (models.length) setMessage(tr ? 'Model listesi yenilendi.' : 'Models refreshed from the signed-in account.');
      await refreshProviderStatus();
    } catch (caught) {
      await refreshConnection();
      setError(caught instanceof Error ? caught.message : 'ChatGPT model list could not be refreshed.');
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/ai-auth/chatgpt/test', {
        method: 'POST',
        headers: { ...LOCAL_HEADER, 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ modelId }),
      });
      const data = await response.json() as {
        ok?: boolean;
        message?: string;
        completed?: boolean;
        stageDiagnostic?: {
          readonly stage?: string;
          readonly outcomeClassification?: string;
          readonly durationMs?: number;
          readonly requestByteLength?: number;
          readonly responseByteLength?: number;
          readonly errorCode?: string;
        };
      };
      if (!response.ok || data.ok !== true || data.completed !== true) {
        const diag = data.stageDiagnostic;
        const diagText = diag
          ? ` [stage=${diag.stage ?? 'unknown'}, outcome=${diag.outcomeClassification ?? 'unknown'}, duration=${Math.max(0, Math.round(diag.durationMs ?? 0))}ms, req=${Math.max(0, Math.round(diag.requestByteLength ?? 0))}B${
              typeof diag.responseByteLength === 'number' ? `, res=${Math.max(0, Math.round(diag.responseByteLength))}B` : ''
            }${typeof diag.errorCode === 'string' ? `, code=${diag.errorCode}` : ''}]`
          : '';
        throw new Error(`${data.message || 'ChatGPT plan test did not complete.'}${diagText}`);
      }
      const connection = await refreshConnection();
      if (connection?.authenticated && connection.planUsageEnabled &&
          connection.accountRef === status?.connection.accountRef &&
          connection.credentialEpoch === status?.connection.credentialEpoch &&
          connection.selectedModelId === modelId && connection.lastSuccessfulTestIso) {
        setMessage(tr ? 'ChatGPT plan bağlantısı yanıt verdi.' : 'ChatGPT plan connection completed a response.');
      }
    } catch (caught) {
      await refreshConnection();
      setError(caught instanceof Error ? caught.message : 'ChatGPT plan test did not complete.');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/ai-auth/chatgpt/disconnect', {
        method: 'POST',
        headers: LOCAL_HEADER,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await response.json() as { ok?: boolean; message?: string };
      if (!response.ok || !data.ok) throw new Error(data.message || 'ChatGPT disconnect did not complete.');
      setMessage(tr ? 'Bu sunucu oturumundaki ChatGPT erişimi kaldırıldı.' : 'ChatGPT access was cleared from this server session.');
      await refresh();
      await refreshProviderStatus();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'ChatGPT disconnect did not complete.');
    } finally {
      setBusy(false);
    }
  };

  const removeRegistration = async () => {
    if (!accountRef || !status?.accounts.some((account) => account.accountRef === accountRef)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/ai-auth/chatgpt/registrations', {
        method: 'DELETE',
        headers: { ...LOCAL_HEADER, 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ accountRef }),
      });
      const data = await response.json() as { ok?: boolean; message?: string; disconnected?: boolean; signInCancelled?: boolean; revocationAttempted?: boolean; revocationConfirmed?: boolean | null };
      if (!response.ok || !data.ok) throw new Error(data.message || 'Saved ChatGPT registration could not be removed.');
      setAccountRef('');
      setModelId('');
      setMessage(data.signInCancelled && !data.disconnected
        ? (tr
          ? 'Kayıt silindi ve bu hesap için bekleyen giriş iptal edildi; etkin hesap bağlantısı korundu.'
          : 'Saved registration was removed and its pending sign-in was cancelled; the active account remains connected.')
        : data.revocationAttempted && data.revocationConfirmed === false
        ? (tr
          ? 'Kayıtlı hesap bilgisi silindi ve yerel oturum kapatıldı; sağlayıcı belirteç iptalini doğrulayamadı.'
          : 'Saved registration was removed and the local session was cleared; the provider did not confirm token revocation.')
        : (tr
          ? 'Kayıtlı hesap bilgisi bu yerel kurulumdan silindi.'
          : 'Saved account registration was removed from this local installation.'));
      await refresh();
      await refreshProviderStatus();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Saved ChatGPT registration could not be removed.');
    } finally {
      setBusy(false);
    }
  };

  const connected = Boolean(status?.connection.authenticated);
  const planReady = Boolean(status?.connection.planUsageEnabled);
  const models = status?.connection.models ?? [];
  const testedModel = models.find((model) => model.id === status?.connection.selectedModelId);
  const testedAt = status?.connection.lastSuccessfulTestIso;

  return (
    <section className="stack-sm" data-testid="local-chatgpt-connection-card" style={{ padding: '0.75rem', background: '#fff', border: '1px solid var(--d-border)', borderRadius: '6px' }}>
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <strong>{tr ? 'ChatGPT planı · yerel bağlantı' : 'ChatGPT plan · local connection'}</strong>
          <div className="small muted">{tr ? 'Yerel TermForge sürecinden resmi Sign in with ChatGPT. API anahtarı kullanmaz.' : 'Official Sign in with ChatGPT from the local TermForge process. Does not use an API key.'}</div>
        </div>
        <span className={connected ? 'tag tag-green' : 'tag'}>{connected ? (tr ? 'Oturum açıldı' : 'Signed in') : (tr ? 'Bağlı değil' : 'Not connected')}</span>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {tr
          ? 'ChatGPT plan kullanımı, API faturalandırmasından ayrıdır. Kullanılabilir modeller ve doğrudan plan erişimi yalnızca hesap yanıtı ve verilen izinlerle doğrulanır; kullanım sınırları ve erişim garantisi verilmez.'
          : 'ChatGPT plan usage is separate from API billing. Available models and direct plan access are verified only from the account response and granted scopes; usage limits and availability are not guaranteed.'}
      </p>
      {status?.eligibilityNotice && <div className="banner banner-warning small" role="status">{status.eligibilityNotice}</div>}
      {connected && <dl className="settings-status-list">
        <dt>{tr ? 'Plan kullanımı izni' : 'Plan use permission'}</dt><dd>{planReady ? (tr ? 'Verildi' : 'Granted') : (tr ? 'Verilmedi' : 'Not granted')}</dd>
        <dt>{tr ? 'Erişim belirteci' : 'Access token'}</dt><dd>{status?.connection.accessTokenFresh === true ? (tr ? 'Etkin' : 'Fresh') : (tr ? 'Yenilenmesi gerekiyor' : 'Needs refresh')}</dd>
        <dt>{tr ? 'Son model listesi' : 'Model catalogue'}</dt>
        <dd>{models.length || status?.connection.modelsFetchedAt
          ? `${models.length} ${tr ? 'hesap modeli' : 'account models'}` : (tr ? 'Henüz alınmadı' : 'Not fetched yet')}</dd>
        <dt>{tr ? 'Son başarılı test' : 'Last successful test'}</dt>
        <dd>{testedModel && typeof testedAt === 'string' && Number.isFinite(Date.parse(testedAt))
          ? `${testedModel.displayName} · ${testedAt}` : (tr ? 'Henüz test edilmedi' : 'Not tested')}</dd>
      </dl>}
      {connected && planReady && status?.connection.modelsFetchedAt && !models.length &&
        <div className="banner banner-warning small" role="status">
          {tr ? 'Hesap listesinden test edilebilecek bir model alınamadı. Plan iznini kontrol edip modelleri yenileyin.'
            : 'No testable model was found in the account catalogue. Check plan access and refresh models.'}
        </div>}
      {Boolean(status?.accounts.length) && <label className="small">
        {tr ? 'Kayıtlı hesap bağlantısı' : 'Saved account registration'}
        <select className="input" value={accountRef} onChange={(event) => setAccountRef(event.target.value)} style={{ width: '100%' }}>
          <option value="">{tr ? 'Yeni hesap veya çalışma alanı' : 'New account or workspace'}</option>
          {status?.accounts.map((account) => <option key={account.accountRef} value={account.accountRef}>{tr ? 'Daha önce bağlanan hesap' : 'Previously connected account'} · {new Date(account.lastValidatedAt).toLocaleDateString()}</option>)}
        </select>
      </label>}
      {Boolean(accountRef && status?.accounts.some((account) => account.accountRef === accountRef)) && <button className="btn btn-sm" type="button" disabled={busy} onClick={() => void removeRegistration()}>
        {tr ? 'Kayıtlı hesabı bu cihazdan sil' : 'Forget saved account on this device'}
      </button>}
      {connected && <div className="row-inline" style={{ flexWrap: 'wrap' }}>
        <button className="btn btn-sm" type="button" disabled={busy || !planReady} onClick={() => void refreshModels()}>{tr ? 'Modelleri yenile' : 'Refresh models'}</button>
        {models.length > 0 && <select className="input" aria-label={tr ? 'ChatGPT modeli' : 'ChatGPT model'} value={modelId} onChange={(event) => setModelId(event.target.value)}>
          {models.map((model) => <option key={model.id} value={model.id}>{model.displayName}</option>)}
        </select>}
        <button className="btn btn-sm" type="button" disabled={busy || !planReady || !models.some((model) => model.id === modelId)} onClick={() => void testConnection()}>{tr ? 'Bağlantıyı test et' : 'Test connection'}</button>
        <button className="btn btn-sm" type="button" disabled={busy} onClick={() => void disconnect()}>{tr ? 'Bu oturumdan ayır' : 'Disconnect this session'}</button>
      </div>}
      <div className="row-inline" style={{ flexWrap: 'wrap' }}>
        {!connected && <button className="btn btn-sm btn-primary" type="button" disabled={busy || !status?.localRuntimeEnabled || !status.localUsePathAvailable} onClick={() => void beginSignIn()}>{busy ? (tr ? 'Bekleyin…' : 'Please wait…') : (tr ? 'ChatGPT ile devam et' : 'Continue with ChatGPT')}</button>}
        <button className="btn btn-sm" type="button" disabled={busy} onClick={() => void refreshConnection()}>{tr ? 'Durumu yenile' : 'Refresh status'}</button>
      </div>
      {message && <div className="small" role="status">{message}</div>}
      {error && <div className="banner banner-warning small" role="alert">{error}</div>}
    </section>
  );
}
