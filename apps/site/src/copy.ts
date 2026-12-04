/** Copy to clipboard: the quick-start commands and every agent config. */

const COPY_ICON =
  '<svg class="label-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const DONE_ICON =
  '<svg class="label-done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

/** The text the commands block copies: its command lines, without prompts or output. */
export function commandText(root: ParentNode): string {
  return [...root.querySelectorAll('[data-copy-line]')].map((el) => el.textContent ?? '').join('\n');
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers, or a page without clipboard permission: a hidden textarea and execCommand.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

function wire(button: HTMLButtonElement, text: () => string, status: HTMLElement) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    const ok = await writeClipboard(text());
    status.textContent = ok ? 'Copied to the clipboard' : 'Copy failed: select the text and copy it';
    button.classList.toggle('copied', ok);
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.classList.remove('copied');
      status.textContent = '';
    }, 1800);
  });
}

export function initCopy(doc: Document) {
  const status = doc.createElement('div');
  status.className = 'sr-only';
  status.setAttribute('role', 'status');
  doc.body.append(status);

  const commands = doc.querySelector<HTMLButtonElement>('[data-copy-lines]');
  const block = commands?.parentElement;
  if (commands && block) wire(commands, () => commandText(block), status);

  for (const pre of doc.querySelectorAll<HTMLElement>('[data-copy-src]')) {
    const card = pre.closest('.config');
    if (!card) continue;
    const name = card.querySelector('.config-head')?.firstChild?.textContent?.trim() ?? 'config';
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'copy-btn light';
    button.setAttribute('aria-label', `Copy the ${name} config`);
    button.innerHTML = `${COPY_ICON}${DONE_ICON}<span class="label-copy">Copy</span><span class="label-done">Copied</span>`;
    card.append(button);
    wire(button, () => pre.textContent ?? '', status);
  }
}
