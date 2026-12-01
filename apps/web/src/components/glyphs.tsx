/** Tiny shape glyphs for the toolbar and inspector. */
import type { Shape } from '@diagrammar/core';

export function ShapeGlyph({ shape, size = 18 }: { shape: Shape | string; size?: number }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' as const };
  let body;
  switch (shape) {
    case 'rect':
      body = <rect x="3" y="5" width="18" height="14" rx="1" {...p} />;
      break;
    case 'circle':
      body = <circle cx="12" cy="12" r="8" {...p} />;
      break;
    case 'ellipse':
      body = <ellipse cx="12" cy="12" rx="10" ry="6.5" {...p} />;
      break;
    case 'diamond':
      body = <path d="M12 3L21 12L12 21L3 12Z" {...p} />;
      break;
    case 'cylinder':
      body = (
        <g {...p}>
          <path d="M5 6.5v11c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-11" />
          <ellipse cx="12" cy="6.5" rx="7" ry="2.5" />
        </g>
      );
      break;
    case 'person':
      body = (
        <g {...p}>
          <circle cx="12" cy="7.5" r="3.5" />
          <path d="M5 20c0-4 3.1-7 7-7s7 3 7 7" />
        </g>
      );
      break;
    case 'cloud':
      body = <path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.6 9.2 4.7 4.7 0 0 0 7 18.5Z" {...p} />;
      break;
    case 'hexagon':
      body = <path d="M7 5h10l4.5 7L17 19H7l-4.5-7Z" {...p} />;
      break;
    case 'document':
      body = <path d="M4 4h16v13c-2.7-1.6-5.3 2.6-8 1-2.7-1.6-5.3 2.6-8 1Z" {...p} />;
      break;
    case 'queue':
      body = (
        <g {...p}>
          <path d="M6 6h12a2.5 6 0 0 1 0 12H6a2.5 6 0 0 1 0-12Z" />
          <path d="M18 6a2.5 6 0 0 0 0 12" />
        </g>
      );
      break;
    case 'note':
      body = (
        <g {...p}>
          <path d="M4 4h12l4 4v12H4Z" />
          <path d="M16 4v4h4" />
        </g>
      );
      break;
    case 'parallelogram':
      body = <path d="M7 5h14l-4 14H3Z" {...p} />;
      break;
    case 'stadium':
      body = <rect x="2.5" y="6.5" width="19" height="11" rx="5.5" {...p} />;
      break;
    case 'text':
      body = <path d="M6 6h12M12 6v13M9.5 19h5" {...p} strokeLinecap="round" />;
      break;
    case 'icon':
      body = (
        <g {...p}>
          <rect x="4" y="4" width="16" height="16" rx="4" />
          <path d="M8 15l2.5-3 2 2 1.5-2 2 3" strokeLinecap="round" />
          <circle cx="9.5" cy="9" r="1.2" />
        </g>
      );
      break;
    default:
      body = <rect x="3" y="5" width="18" height="14" rx="4" {...p} />;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {body}
    </svg>
  );
}

export function IconPreview({ svg, size = 20 }: { svg?: string; size?: number }) {
  if (!svg) return <span className="icon-preview empty" style={{ width: size, height: size }} />;
  return <span className="icon-preview" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Inline SVG markup for an Iconify icon body. */
export function iconMarkup(data: { body: string; width: number; height: number } | undefined): string | undefined {
  if (!data) return undefined;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${data.width} ${data.height}" width="100%" height="100%">${data.body}</svg>`;
}
