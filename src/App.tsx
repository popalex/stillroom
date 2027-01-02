import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type { Catalog, Envelope, Packet, Status } from '../shared/protocol';
import { api } from './api';
import {
  createVault,
  decryptCatalog,
  encryptCatalog,
  recoverVault,
  unlockVault,
  type VaultKey,
} from './crypto/vault';
import { Gallery } from './Gallery';

export type OpenVault = { vault: VaultKey; catalog: Catalog; revision: number };
export const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';
export function Icon({
  name,
  size = 20,
}: {
  name:
    | 'lock'
    | 'plus'
    | 'grid'
    | 'close'
    | 'arrow'
    | 'download'
    | 'devices'
    | 'in'
    | 'out'
    | 'check'
    | 'search'
    | 'sort'
    | 'more'
    | 'edit'
    | 'trash'
    | 'sun'
    | 'moon'
    | 'contrast'
    | 'size-small'
    | 'size-large';
  size?: number;
}) {
  const paths = {
    lock: (
      <>
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    sort: <path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3" />,
    more: (
      <>
        <circle cx="5" cy="12" r="1.2" fill="currentColor" />
        <circle cx="12" cy="12" r="1.2" fill="currentColor" />
        <circle cx="19" cy="12" r="1.2" fill="currentColor" />
      </>
    ),
    edit: <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />,
    trash: <path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </>
    ),
    moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
    'size-small': (
      <>
        <rect x="3" y="3" width="4.5" height="4.5" rx="1" />
        <rect x="9.75" y="3" width="4.5" height="4.5" rx="1" />
        <rect x="16.5" y="3" width="4.5" height="4.5" rx="1" />
        <rect x="3" y="9.75" width="4.5" height="4.5" rx="1" />
        <rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1" />
        <rect x="16.5" y="9.75" width="4.5" height="4.5" rx="1" />
        <rect x="3" y="16.5" width="4.5" height="4.5" rx="1" />
        <rect x="9.75" y="16.5" width="4.5" height="4.5" rx="1" />
        <rect x="16.5" y="16.5" width="4.5" height="4.5" rx="1" />
      </>
    ),
    'size-large': <rect x="4" y="4" width="16" height="16" rx="2" />,
    contrast: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
      </>
    ),
    in: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4.4-4.4M11 8v6M8 11h6" />
      </>
    ),
    out: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4.4-4.4M8 11h6" />
      </>
    ),
    arrow: <path d="m9 5 7 7-7 7" />,
    download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />,
    devices: (
      <>
        <rect x="2" y="3" width="15" height="12" rx="2" />
        <path d="M6 20h7M9 15v5" />
        <rect x="16" y="9" width="6" height="12" rx="1" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
export function Brand({ home }: { home?: () => void }) {
  const content = (
    <>
      <span className="brand-mark" aria-hidden="true">
        <span />
      </span>
      <span>stillroom</span>
    </>
  );
  return home ? (
    <button
      className="brand brand-home"
      aria-label="stillroom, show all photographs"
      onClick={home}
    >
      {content}
    </button>
  ) : (
    <div className="brand">{content}</div>
  );
}
export function ErrorNotice({ error }: { error: string }) {
  return error ? (
    <div className="error" role="alert">
      {error}
    </div>
  ) : null;
}
export function useTask() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const controller = useRef(new AbortController());
  const pending = useRef(false);
  useEffect(() => () => controller.current.abort(), []);
  const run = async (task: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current || controller.current.signal.aborted) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await task(controller.current.signal);
    } catch (e) {
      if (!controller.current.signal.aborted) setError(message(e));
    } finally {
      pending.current = false;
      if (!controller.current.signal.aborted) setBusy(false);
    }
  };
  return { busy, error, setError, run, signal: controller.current.signal };
}
export function Dialog({
  title,
  onClose,
  children,
  className = '',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect, because its cleanup runs while the dialog is still in the page.
  // Only then does closing it return focus to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label={title}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button className="icon-button" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function App() {
  const [status, setStatus] = useState<Status | null>(null),
    [opened, setOpened] = useState<OpenVault | null>(null),
    [error, setError] = useState('');
  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api<Status>('/status'));
    } catch (e) {
      setError(message(e));
    }
  }, []);
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);
  const lock = useCallback(() => {
    // Close the gallery now rather than on the next render, so its downloads are
    // cancelled before the session ends.
    flushSync(() => {
      setOpened(null);
      setStatus((s) => (s ? { ...s, user: null } : s));
    });
    void api('/auth/logout', 'POST').catch(() => {});
  }, []);
  useEffect(() => {
    if (!status?.user) return;
    let lastAction = Date.now(),
      lastContact = lastAction,
      contacting = false;
    const controller = new AbortController();
    const activity = () => {
      lastAction = Date.now();
    };
    const check = () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastAction > 5 * 60_000)
        return lock();
      // The server ends a session after five minutes without a request, and zooming or
      // scrolling through loaded photos sends none. Tell it about activity it missed.
      if (contacting || lastAction <= lastContact || Date.now() - lastContact < 60_000) return;
      const started = Date.now();
      contacting = true;
      void api<Status>('/status', 'GET', undefined, controller.signal)
        .then((current) => {
          lastContact = started;
          // The session has ended, for example because this device was revoked.
          if (!current.user && !controller.signal.aborted) lock();
        })
        .catch(() => {})
        .finally(() => {
          contacting = false;
        });
    };
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
    for (const name of events) window.addEventListener(name, activity, { passive: true });
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 10_000);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      for (const name of events) window.removeEventListener(name, activity);
    };
  }, [status?.user, lock]);
  if (opened && status?.user) return <Gallery initial={opened} user={status.user} onLock={lock} />;
  return (
    <div className="gate-layout">
      <aside className="gate-intro">
        <Brand />
        <div className="intro-copy">
          <p className="eyebrow">YOUR PRIVATE COLLECTION</p>
          <h1>
            A quiet place
            <br />
            for your photographs.
          </h1>
          <p>
            Upload here. Browse on your other devices.
            <br />
            Keep the collection in your hands.
          </p>
        </div>
        <div className="contact-sheet" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i}>
              <span>{String(i + 1).padStart(2, '0')}</span>
            </div>
          ))}
        </div>
        <p className="intro-footer">
          <Icon name="lock" size={15} /> Private access · Encrypted collection
        </p>
      </aside>
      <main className="gate-main">
        <div className="mobile-brand">
          <Brand />
        </div>
        <div className="gate-form">
          {error ? (
            <>
              <ErrorNotice error={error} />
              <button
                onClick={() => {
                  setError('');
                  void loadStatus();
                }}
              >
                Retry connection
              </button>
            </>
          ) : !status ? (
            <p role="status">Opening Stillroom…</p>
          ) : !status.user ? (
            <AuthGate registered={status.registered} onReady={loadStatus} />
          ) : (
            <VaultGate status={status} onOpen={setOpened} onLock={lock} />
          )}
        </div>
        <p className="gate-footnote">Your collection stays locked until you unlock it.</p>
      </main>
    </div>
  );
}
function AuthGate({ registered, onReady }: { registered: boolean; onReady: () => Promise<void> }) {
  const [enroll, setEnroll] = useState(!registered),
    [code, setCode] = useState(''),
    [label, setLabel] = useState('');
  const task = useTask();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void task.run(async (signal) => {
      if (enroll) {
        const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>(
          '/auth/register/options',
          'POST',
          { token: code.trim(), label: label.trim() },
          signal,
        );
        const response = await startRegistration({ optionsJSON });
        signal.throwIfAborted();
        await api('/auth/register/verify', 'POST', response, signal);
      } else {
        const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>(
          '/auth/login/options',
          'POST',
          {},
          signal,
        );
        const response = await startAuthentication({ optionsJSON });
        signal.throwIfAborted();
        await api('/auth/login/verify', 'POST', response, signal);
      }
      signal.throwIfAborted();
      await onReady();
    });
  };
  return (
    <>
      <span className="step-label">{enroll ? 'DEVICE SETUP' : 'WELCOME BACK'}</span>
      <h2>{enroll ? 'Add this device' : 'Open your collection'}</h2>
      <p className="muted">
        {enroll
          ? registered
            ? 'Enter the enrollment code from your upload device, then create a passkey.'
            : 'Use the setup code from the server to register your first passkey.'
          : 'Sign in with your passkey, then unlock your images.'}
      </p>
      <form onSubmit={submit}>
        {enroll && (
          <>
            <label>
              Device name
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
                maxLength={80}
                placeholder="My upload PC"
                autoComplete="off"
              />
            </label>
            <label>
              Enrollment code
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                autoComplete="off"
                spellCheck={false}
                className="mono"
              />
            </label>
          </>
        )}
        <ErrorNotice error={task.error} />
        <button className="primary wide" disabled={task.busy}>
          {task.busy
            ? 'Waiting for your passkey…'
            : enroll
              ? 'Create passkey'
              : 'Sign in with passkey'}
          <Icon name="arrow" size={17} />
        </button>
      </form>
      {registered && (
        <button
          className="text-button"
          disabled={task.busy}
          onClick={() => {
            setEnroll(!enroll);
            task.setError('');
          }}
        >
          {enroll ? 'Already enrolled? Sign in' : 'Set up a new device'}
        </button>
      )}
    </>
  );
}
function VaultGate({
  status,
  onOpen,
  onLock,
}: {
  status: Status;
  onOpen: (v: OpenVault) => void;
  onLock: () => void;
}) {
  const task = useTask();
  const [passphrase, setPassphrase] = useState(''),
    [confirmation, setConfirmation] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false),
    [recoverySecret, setRecoverySecret] = useState('');
  const [created, setCreated] = useState<Awaited<ReturnType<typeof createVault>> | null>(null),
    [saved, setSaved] = useState(false);
  const create = !status.vaultExists;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void task.run(async (signal) => {
      if (create) {
        if (passphrase !== confirmation) throw new Error('The passphrases do not match.');
        const result = await createVault(passphrase);
        signal.throwIfAborted();
        setPassphrase('');
        setConfirmation('');
        setCreated(result);
      } else {
        const data = await api<{ envelope: Envelope; catalog: Packet; revision: number }>(
          '/vault',
          'GET',
          undefined,
          signal,
        );
        let vault: VaultKey;
        if (recoveryMode) {
          if (passphrase !== confirmation) throw new Error('The passphrases do not match.');
          const result = await recoverVault(data.envelope, recoverySecret, passphrase);
          signal.throwIfAborted();
          const updated = await api<{ revision: number }>(
            '/vault/envelope',
            'PUT',
            { envelope: result.envelope, revision: data.revision },
            signal,
          );
          vault = result.vault;
          data.revision = updated.revision;
        } else vault = await unlockVault(data.envelope, passphrase);
        signal.throwIfAborted();
        const catalog = await decryptCatalog(vault, data.catalog);
        signal.throwIfAborted();
        setPassphrase('');
        setRecoverySecret('');
        onOpen({ vault, catalog, revision: data.revision });
      }
    });
  };
  if (create && status.user?.role !== 'admin')
    return (
      <>
        <h2>Your vault is not ready yet</h2>
        <p>Create the collection on your upload PC first.</p>
        <button onClick={onLock}>Sign out</button>
      </>
    );
  if (created)
    return (
      <>
        <span className="step-label">KEEP THIS OFFLINE</span>
        <h2>Save your recovery secret</h2>
        <p className="muted">
          This can recover your images if you forget the vault passphrase. Store it separately from
          the server and backups.
        </p>
        <output className="recovery-secret">{created.recovery}</output>
        <label className="checkbox">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I
          saved the recovery secret somewhere safe.
        </label>
        <ErrorNotice error={task.error} />
        <button
          className="primary wide"
          disabled={!saved || task.busy}
          onClick={() =>
            void task.run(async (signal) => {
              const catalog: Catalog = { v: 1, categories: [], images: [] };
              const encrypted = await encryptCatalog(created.vault, catalog);
              signal.throwIfAborted();
              const { revision } = await api<{ revision: number }>(
                '/vault',
                'POST',
                { envelope: created.envelope, catalog: encrypted },
                signal,
              );
              signal.throwIfAborted();
              onOpen({ vault: created.vault, catalog, revision });
            })
          }
        >
          {task.busy ? 'Creating your vault…' : 'Open the empty collection'}
        </button>
      </>
    );
  return (
    <>
      <span className="step-label">{status.user?.label}</span>
      <h2>
        {create
          ? 'Create your image vault'
          : recoveryMode
            ? 'Recover your vault'
            : 'Unlock your images'}
      </h2>
      <p className="muted">
        {create
          ? 'Choose a long passphrase to unlock your collection on each device.'
          : recoveryMode
            ? 'Use your offline recovery secret to set a new vault passphrase.'
            : 'Enter your vault passphrase. It stays on this device.'}
      </p>
      <form onSubmit={submit}>
        {recoveryMode && (
          <label>
            Recovery secret
            <input
              value={recoverySecret}
              onChange={(e) => setRecoverySecret(e.target.value)}
              required
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
        <label>
          {recoveryMode ? 'New vault passphrase' : 'Vault passphrase'}
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            required
            minLength={create || recoveryMode ? 20 : undefined}
            autoComplete={create || recoveryMode ? 'new-password' : 'current-password'}
            autoFocus
          />
        </label>
        {(create || recoveryMode) && (
          <label>
            Confirm passphrase
            <input
              type="password"
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              required
              autoComplete="new-password"
            />
          </label>
        )}
        <ErrorNotice error={task.error} />
        <button className="primary wide" disabled={task.busy}>
          {task.busy
            ? 'Unlocking…'
            : create
              ? 'Create encrypted vault'
              : recoveryMode
                ? 'Recover and unlock'
                : 'Unlock collection'}
          <Icon name="lock" size={17} />
        </button>
      </form>
      {!create && status.user?.role === 'admin' && (
        <button
          className="text-button"
          disabled={task.busy}
          onClick={() => {
            setRecoveryMode(!recoveryMode);
            setPassphrase('');
            setConfirmation('');
            task.setError('');
          }}
        >
          {recoveryMode ? 'Use my passphrase' : 'Use a recovery secret'}
        </button>
      )}
      <button className="text-button" onClick={onLock}>
        Sign out
      </button>
    </>
  );
}
