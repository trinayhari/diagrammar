/** Adds the floating shadow to the nav pills once the page scrolls. */
export function initNavShadow(nav: HTMLElement | null) {
  if (!nav) return;
  const update = () => nav.classList.toggle('scrolled', window.scrollY > 8);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

/** The menu pill below 900 px: opens a panel of links, closes on Escape, a link, or a click outside. */
export function initMenu(button: HTMLButtonElement | null, panel: HTMLElement | null) {
  if (!button || !panel) return;
  const set = (open: boolean) => {
    button.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
  };
  button.addEventListener('click', () => set(panel.hidden));
  panel.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      set(false);
      button.focus();
    }
  });
  document.addEventListener('click', (e) => {
    const t = e.target as Node;
    if (!panel.hidden && !panel.contains(t) && !button.contains(t)) set(false);
  });
}
