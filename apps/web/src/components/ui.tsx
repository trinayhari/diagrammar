import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, X } from 'lucide-react';

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(' ');
}

export function IconButton(props: {
  label: string;
  shortcut?: string;
  onClick?: (e: React.MouseEvent) => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
  size?: 'xs' | 'sm' | 'md';
  /** Tooltip text when it should differ from the label. */
  tip?: string;
}) {
  const tip = props.tip ?? (props.shortcut ? `${props.label} (${props.shortcut})` : props.label);
  return (
    <button
      type="button"
      className={cx('icon-btn', props.size && props.size !== 'md' && props.size, props.active && 'active', props.className)}
      aria-label={props.label}
      data-tip={tip}
      aria-pressed={props.active}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

export function Button(props: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'ghost' | 'danger' | 'default';
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  title?: string;
  autoFocus?: boolean;
  /** The button's name when its label can be hidden (a narrow top bar shows only the icon). */
  'aria-label'?: string;
}) {
  return (
    <button
      type={props.type ?? 'button'}
      aria-label={props['aria-label']}
      className={cx('btn', props.variant && props.variant !== 'default' && props.variant, props.className)}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      autoFocus={props.autoFocus}
    >
      {props.children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/** A segmented control (radio group): icon + label items, the chosen one raised. */
/**
 * A radio group's keys (WAI-ARIA): one Tab stop (the checked radio), arrows move and choose, Home/End jump.
 * Call from the group's onKeyDown; it focuses the newly checked radio.
 */
export function radioGroupKeys<T>(e: React.KeyboardEvent<HTMLElement>, values: T[], value: T, onChange: (v: T) => void) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  const i = values.indexOf(value);
  let next = -1;
  if (step) next = ((i < 0 ? 0 : i + step) + values.length) % values.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = values.length - 1;
  if (next < 0) return;
  e.preventDefault();
  e.stopPropagation();
  onChange(values[next]);
  const radios = e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
  radios[next]?.focus();
}

export function Segmented<T extends string>(props: {
  value: T;
  options: Array<{ value: T; label: string; icon?: ReactNode; tip?: string }>;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div className={cx('segmented', props.className)} role="radiogroup" aria-label={props.label} onKeyDown={(e) => radioGroupKeys(e, props.options.map((o) => o.value), props.value, props.onChange)}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={props.value === o.value}
          tabIndex={props.value === o.value || !props.options.some((x) => x.value === props.value) ? 0 : -1}
          data-tip={o.tip}
          aria-label={o.label}
          className={cx(props.value === o.value && 'on')}
          onClick={() => props.onChange(o.value)}
        >
          {o.icon}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** A person's avatar (initials) or an agent's (pink, sparkles). */
export function Avatar(props: { agent?: boolean; initials?: string; title?: string; size?: 'sm' | 'md' }) {
  return (
    <span className={cx('avatar', props.agent && 'agent', props.size === 'sm' && 'sm')} title={props.title} aria-label={props.title} role={props.title ? 'img' : undefined}>
      {props.agent ? <Sparkles size={props.size === 'sm' ? 11 : 12} strokeWidth={2} /> : props.initials}
    </span>
  );
}

/** A dropdown menu anchored to its trigger. Closes on outside click, Escape, or choosing an item. */
export function Menu(props: { trigger: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    // Keyboard: arrows, Home and End move through the items (from the trigger too), Escape closes and gives focus
    // back to the trigger, Tab closes. Captured so the editor's own arrow-key nudge doesn't also run.
    const key = (e: KeyboardEvent) => {
      const wrap = ref.current;
      const inside = !!wrap && wrap.contains(document.activeElement);
      if (e.key === 'Escape') {
        setOpen(false);
        if (inside) wrap!.querySelector<HTMLElement>('button:not([role="menuitem"])')?.focus();
        return;
      }
      if (e.key === 'Tab') return setOpen(false);
      if (!inside || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = [...wrap!.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
      if (!items.length) return;
      e.preventDefault();
      e.stopPropagation();
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (i + 1) % items.length : i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length;
      items[next].focus();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className={cx('menu-wrap', props.className)} ref={ref}>
      {props.trigger(open, () => setOpen((o) => !o))}
      {open && (
        <div className={cx('menu', props.align === 'right' && 'right')} role="menu">
          {props.children(close)}
        </div>
      )}
    </div>
  );
}

export function MenuItem(props: { icon?: ReactNode; children: ReactNode; hint?: ReactNode; onClick: () => void; danger?: boolean; checked?: boolean }) {
  return (
    <button type="button" role="menuitem" className={cx('menu-item', props.danger && 'danger', props.checked && 'checked')} onClick={props.onClick}>
      <span className="menu-icon">{props.icon}</span>
      <span className="menu-label">{props.children}</span>
      {props.hint && <span className="menu-hint">{props.hint}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-sep" role="separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="menu-heading">{children}</div>;
}

export function Dialog(props: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; className?: string; description?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose.current();
      } else if (e.key === 'Tab' && ref.current) {
        // Keep focus inside the dialog (aria-modal).
        const items = [...ref.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
          (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
        );
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !ref.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !ref.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  useLayoutEffect(() => {
    // Focus the first field (or the primary button) and give focus back to where it was on close.
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current?.querySelector<HTMLElement>('[autofocus], input, textarea, button.primary') ?? ref.current;
    el?.focus();
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        className={cx('dialog', props.className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={props.description ? descId : undefined}
        tabIndex={-1}
        style={{ width: props.width }}
        ref={ref}
      >
        <div className="dialog-head">
          <div>
            <h2 id={titleId}>{props.title}</h2>
            {props.description && (
              <p className="dialog-desc" id={descId}>
                {props.description}
              </p>
            )}
          </div>
          <IconButton label="Close" onClick={props.onClose}>
            <X size={16} strokeWidth={1.75} />
          </IconButton>
        </div>
        <div className="dialog-body">{props.children}</div>
        {props.footer && <div className="dialog-foot">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// --- Toasts ------------------------------------------------------------------------------------

export interface Toast {
  id: number;
  message: string;
  hint?: string;
  kind?: 'info' | 'error' | 'success';
  action?: { label: string; run: () => void };
}

const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++seq.current;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    // A toast with an action (Undo, Restore) stays long enough to use it.
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), t.action ? 8000 : t.kind === 'error' ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx('toast', t.kind)}>
            <div className="toast-text">
              <div>{t.message}</div>
              {t.hint && <div className="toast-hint">{t.hint}</div>}
            </div>
            {t.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  t.action!.run();
                  setToasts((ts) => ts.filter((x) => x.id !== t.id));
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Copy text, with a toast. */
export function useCopy() {
  const toast = useToast();
  return useCallback(
    async (text: string, what = 'Copied to clipboard') => {
      try {
        await navigator.clipboard.writeText(text);
        toast({ message: what, kind: 'success' });
      } catch {
        toast({ message: 'Could not copy', hint: 'Your browser blocked clipboard access.', kind: 'error' });
      }
    },
    [toast],
  );
}
