import { useEffect, useState } from 'react';
import { Icon } from './Icons.jsx';
import { toneForStatus, humanize } from '../lib/format.js';

export function Spinner({ size = 18 }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />;
}

export function Loader({ label = 'Loading…' }) {
  return (
    <div className="loader" role="status">
      <Spinner size={22} />
      <span>{label}</span>
    </div>
  );
}

export function ErrorNote({ error, onRetry }) {
  if (!error) return null;
  const details = error.details && typeof error.details === 'object' ? Object.values(error.details).filter(Boolean) : [];
  return (
    <div className="error-note" role="alert">
      <div className="error-note-title">
        <Icon name="alert" size={18} />
        <span>{error.message || 'Something went wrong.'}</span>
      </div>
      {details.length > 0 && (
        <ul className="error-note-list">
          {details.map((d, i) => (
            <li key={i}>{String(d)}</li>
          ))}
        </ul>
      )}
      {onRetry && (
        <button type="button" className="btn btn-sm btn-outline" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Notice({ tone = 'info', children, icon = 'info' }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'danger' ? 'alert' : 'note'}>
      <Icon name={icon} size={18} />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ icon = 'package', title, children, action }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Badge({ children, tone = 'neutral' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function StatusBadge({ status, label }) {
  return <Badge tone={toneForStatus(status)}>{label || humanize(status)}</Badge>;
}

export function Field({ label, error, hint, children, htmlFor }) {
  return (
    <label className={`field ${error ? 'field-error' : ''}`} htmlFor={htmlFor}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-msg">{error}</span>}
    </label>
  );
}

export function Modal({ open, title, onClose, children, footer, wide = false }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={active === t.value} className={`tab ${active === t.value ? 'is-active' : ''}`} onClick={() => onChange(t.value)}>
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pages, onChange }) {
  if (!pages || pages <= 1) return null;
  return (
    <div className="pagination">
      <button type="button" className="btn btn-sm btn-outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <Icon name="arrow-left" size={16} /> Previous
      </button>
      <span className="pagination-info">
        Page {page} of {pages}
      </span>
      <button type="button" className="btn btn-sm btn-outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Next <Icon name="arrow-right" size={16} />
      </button>
    </div>
  );
}

export function QtyStepper({ value, onChange, min = 1, max = 10, disabled = false, size = 'md' }) {
  return (
    <div className={`qty qty-${size}`}>
      <button type="button" aria-label="Decrease quantity" disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>
        <Icon name="minus" size={14} />
      </button>
      <span aria-live="polite">{value}</span>
      <button type="button" aria-label="Increase quantity" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}

export function DangerButton({ onConfirm, children, className = 'btn btn-sm btn-outline-danger', confirmText = 'This cannot be undone. Continue?', ...rest }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async () => {
        if (!window.confirm(confirmText)) return;
        setBusy(true);
        try {
          await onConfirm();
        } finally {
          setBusy(false);
        }
      }}
      {...rest}
    >
      {busy ? <Spinner size={14} /> : children}
    </button>
  );
}

export function Stat({ label, value, hint, tone = 'default' }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function SectionHeading({ eyebrow, title, subtitle, action, align = 'left' }) {
  return (
    <div className={`section-heading section-heading-${align}`}>
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h2 className="display">{title}</h2>
        {subtitle && <p className="section-sub">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageHead({ title, subtitle, actions, backTo, backLabel }) {
  return (
    <div className="page-head">
      <div>
        {backTo && (
          <a href={backTo} className="back-link">
            <Icon name="arrow-left" size={16} /> {backLabel || 'Back'}
          </a>
        )}
        <h1>{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
