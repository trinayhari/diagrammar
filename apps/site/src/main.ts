import { initCopy } from './copy';
import { initMenu, initNavShadow } from './nav';
import { initTabs } from './tabs';

initNavShadow(document.querySelector<HTMLElement>('[data-nav]'));
initMenu(document.querySelector<HTMLButtonElement>('[data-menu-btn]'), document.querySelector<HTMLElement>('[data-menu]'));
for (const list of document.querySelectorAll<HTMLElement>('[data-tabs]')) initTabs(list);
initCopy(document);
