import React, { useEffect, useState } from 'react';
import { initials, type Accent, type User } from '../api';

const PATHS: Record<string, string[]> = {
  home: ['M3 10.6 12 3l9 7.6V21h-6.2v-6.1H9.2V21H3z'],
  chat: ['M21 11.8a7.9 7.9 0 0 1-7.9 7.9H8.4L4 23v-6.2a7.9 7.9 0 1 1 17-5z'],
  status: ['M12 3a9 9 0 1 0 9 9', 'M12 7.5a4.5 4.5 0 1 0 4.5 4.5', 'M12 11.6a.4.4 0 1 0 0 .8.4.4 0 0 0 0-.8z'],
  people: ['M16 19v-1.6a3.4 3.4 0 0 0-3.4-3.4H6.4A3.4 3.4 0 0 0 3 17.4V19', 'M9.5 10.6a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6z', 'M21 19v-1.6a3.4 3.4 0 0 0-2.5-3.3', 'M15.6 4.2a3.3 3.3 0 0 1 0 6.4'],
  bell: ['M18 8.6a6 6 0 1 0-12 0c0 6-2 7.4-2 7.4h16s-2-1.4-2-7.4', 'M13.7 20a2 2 0 0 1-3.4 0'],
  sparkles: ['M12 3.2l1.7 4.6 4.6 1.7-4.6 1.7L12 15.8l-1.7-4.6L5.7 9.5l4.6-1.7z', 'M18.5 15.4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z'],
  user: ['M20 21v-2a4.2 4.2 0 0 0-4.2-4.2H8.2A4.2 4.2 0 0 0 4 19v2', 'M12 10.8a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8z'],
  settings: ['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4.2a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4z'],
  phone: ['M21 16.5v2.6a1.7 1.7 0 0 1-1.9 1.7 17 17 0 0 1-7.4-2.6 16.7 16.7 0 0 1-5.1-5.1A17 17 0 0 1 4 5.6 1.7 1.7 0 0 1 5.7 3.7h2.6a1.7 1.7 0 0 1 1.7 1.5c.1.9.3 1.7.6 2.5a1.7 1.7 0 0 1-.4 1.8L9 10.6a13.6 13.6 0 0 0 5.1 5.1l1.1-1.1a1.7 1.7 0 0 1 1.8-.4c.8.3 1.6.5 2.5.6a1.7 1.7 0 0 1 1.5 1.7z'],
  video: ['M23 7.6 16 12l7 4.4z', 'M14.6 5H4.4A2.4 2.4 0 0 0 2 7.4v9.2A2.4 2.4 0 0 0 4.4 19h10.2a2.4 2.4 0 0 0 2.4-2.4V7.4A2.4 2.4 0 0 0 14.6 5z'],
  plus: ['M12 5v14', 'M5 12h14'],
  send: ['M22 2 11 13', 'M22 2l-7 20-4-9-9-4z'],
  image: ['M21 5.4v13.2A2.4 2.4 0 0 1 18.6 21H5.4A2.4 2.4 0 0 1 3 18.6V5.4A2.4 2.4 0 0 1 5.4 3h13.2A2.4 2.4 0 0 1 21 5.4z', 'M8.6 10.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M21 15.6 16.6 11 5 21'],
  camera: ['M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5L8.5 3h7l2 3H21a2 2 0 0 1 2 2z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  mic: ['M12 15.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 1 0-7 0v6a3.5 3.5 0 0 0 3.5 3.5z', 'M19 11.5a7 7 0 0 1-14 0', 'M12 18.5V22', 'M8.5 22h7'],
  micOff: ['M9 9v3a3 3 0 0 0 5.1 2.1', 'M15 10.3V6a3 3 0 0 0-5.6-1.5', 'M19 11.5a7 7 0 0 1-10.6 6.1', 'M5 11.5a7 7 0 0 0 2 4.9', 'M12 18.5V22', 'M8.5 22h7', 'M2 2l20 20'],
  x: ['M18 6 6 18', 'M6 6l12 12'],
  check: ['M20 6 9 17l-5-5'],
  chevronRight: ['M9 18l6-6-6-6'],
  arrowRight: ['M5 12h14', 'M13 5l7 7-7 7'],
  link: ['M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L11.7 5', 'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12.3 19'],
  lock: ['M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z', 'M7.5 11V7a4.5 4.5 0 0 1 9 0v4'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'M16 17l5-5-5-5', 'M21 12H9'],
  edit: ['M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6', 'M18.4 2.6a2 2 0 0 1 2.8 2.8L12 14.6l-3.6.9.9-3.6z'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.3-4.3'],
  users: ['M17 20v-2a3.6 3.6 0 0 0-3.6-3.6H6.6A3.6 3.6 0 0 0 3 18v2', 'M10 11.2a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2z', 'M21 20v-2a3.6 3.6 0 0 0-2.7-3.5', 'M15.4 4.2a3.6 3.6 0 0 1 0 6.9'],
  shield: ['M12 22s8-3.6 8-10V5.4L12 2 4 5.4V12c0 6.4 8 10 8 10z', 'M9.2 12.2l2 2 3.6-3.8'],
  gift: ['M20 12v9H4v-9', 'M2 7.6h20V12H2z', 'M12 21V7.6', 'M12 7.6H7.6a2.8 2.8 0 1 1 0-5.6C11 2 12 7.6 12 7.6z', 'M12 7.6h4.4a2.8 2.8 0 1 0 0-5.6C13 2 12 7.6 12 7.6z'],
  heart: ['M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1l8.8 8.8 8.8-8.8a5 5 0 0 0 0-7.1z'],
  volume: ['M11 5 6 9H2v6h4l5 4z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M18.5 5.5a9 9 0 0 1 0 13'],
  bellOff: ['M18 8.6a6 6 0 0 0-9.3-5', 'M6 8.6c0 6-2 7.4-2 7.4h12', 'M13.7 20a2 2 0 0 1-3.4 0', 'M2 2l20 20'],
  checkDouble: ['M2 12.5l4.5 4.5L15 8', 'M9 17l4.5 4.5L23 12'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5.4l3.4 2'],
  trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6', 'M10 11v5', 'M14 11v5'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  play: ['M7 4l13 8-13 8z'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
};

export function Icon({
  name,
  size = 18,
  className = '',
  filled = false,
}: {
  name: string;
  size?: number;
  className?: string;
  filled?: boolean;
}) {
  const paths = PATHS[name] || PATHS.sparkles;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

export function Avatar({
  user,
  size = 40,
  presence = false,
  className = '',
}: {
  user?: Partial<User> | null;
  size?: number;
  presence?: boolean;
  className?: string;
}) {
  const accent: Accent = (user?.accent as Accent) || 'violet';
  return (
    <div
      className={`avatar ${accent} ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      title={user?.displayName || 'Member'}
    >
      {user?.avatarUrl ? <img src={user.avatarUrl} alt={user.displayName || 'Member'} /> : initials(user?.displayName)}
      {presence && user?.online ? <span className="presence" aria-label="Online" /> : null}
      {user?.birthdayStar ? (
        <span className="star-flag" aria-label="Birthday star">
          ★
        </span>
      ) : null}
    </div>
  );
}

/** The birthday portrait: real photo when one is configured, neon fallback otherwise. */
export function Portrait({
  url,
  name = 'Lavish',
  className = '',
  alt,
}: {
  url?: string | null;
  name?: string;
  className?: string;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);

  if (url && !failed) {
    return <img src={url} alt={alt || `${name} birthday portrait`} className={className} onError={() => setFailed(true)} />;
  }
  return (
    <div
      className={className}
      role="img"
      aria-label={alt || `${name} birthday portrait placeholder`}
      style={{
        width: '100%',
        height: '100%',
        display: 'grid',
        placeItems: 'center',
        background:
          'radial-gradient(circle at 32% 26%, rgba(167,139,250,.95), rgba(76,29,149,.9) 48%, #0a0718 88%)',
      }}
    >
      <div style={{ textAlign: 'center', display: 'grid', gap: 6, justifyItems: 'center' }}>
        <span style={{ fontSize: 52, lineHeight: 1 }}>🎂</span>
        <strong style={{ fontSize: 18, letterSpacing: '0.18em' }}>{name.toUpperCase()}</strong>
        <span style={{ fontSize: 9, letterSpacing: '0.28em', color: 'rgba(255,255,255,.62)' }}>BIRTHDAY STAR</span>
      </div>
    </div>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle ? <p className="tiny" style={{ marginTop: 4 }}>{subtitle}</p> : null}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <Icon name="x" />
          </button>
        </div>
        {children}
        {footer ? <div style={{ marginTop: 16 }}>{footer}</div> : null}
      </div>
    </div>
  );
}

export function Switch({
  on,
  onChange,
  title,
  description,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  title: string;
  description?: string;
}) {
  return (
    <div className="switch">
      <div className="switch-copy">
        <strong>{title}</strong>
        {description ? <span>{description}</span> : null}
      </div>
      <button
        type="button"
        className={`toggle ${on ? 'on' : ''}`}
        role="switch"
        aria-checked={on}
        aria-label={title}
        onClick={() => onChange(!on)}
      />
    </div>
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <b>{title}</b>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

export function AiBadge({ mode }: { mode?: 'provider' | 'offline' | string }) {
  const offline = mode !== 'provider';
  return (
    <span className={`badge ${offline ? 'offline' : 'cyan'}`} title={offline ? 'Local composer — no AI provider key configured' : 'Live AI provider'}>
      <Icon name="sparkles" size={11} />
      {offline ? 'LAVI AI · local mode' : 'LAVI AI · live'}
    </span>
  );
}
