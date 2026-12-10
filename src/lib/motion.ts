// Small animation helpers for the Sandbox. They work on the page as it is drawn,
// so the React code only has to name the places a value moves between.
//
// Elements with `data-anchor` are places a value can fly from or to. Elements
// with `data-exit` fade out as a ghost copy when they disappear.

export const FLIGHT_MS = 520;
const EXIT_MS = 280;

export type Snapshot = {
  anchors: Map<string, DOMRect>;
  exits: Map<string, { clone: HTMLElement; rect: DOMRect }>;
};

const MOTION_KEY = 'pysprout-motion-v1';

export function readMotionSetting() {
  try {
    const saved = localStorage.getItem(MOTION_KEY);
    if (saved === 'on' || saved === 'off') return saved === 'on';
  } catch {}
  return !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function saveMotionSetting(on: boolean) {
  try {
    localStorage.setItem(MOTION_KEY, on ? 'on' : 'off');
  } catch {}
}

/** Where everything that can animate is right now. */
export function snapshot(root: HTMLElement, withExits: boolean): Snapshot {
  const anchors = new Map<string, DOMRect>();
  for (const element of root.querySelectorAll<HTMLElement>('[data-anchor]'))
    anchors.set(element.dataset.anchor!, element.getBoundingClientRect());
  const exits = new Map<string, { clone: HTMLElement; rect: DOMRect }>();
  if (withExits)
    for (const element of root.querySelectorAll<HTMLElement>('[data-exit]')) {
      const rect = element.getBoundingClientRect();
      if (rect.width && rect.height)
        exits.set(element.dataset.exit!, { clone: element.cloneNode(true) as HTMLElement, rect });
    }
  return { anchors, exits };
}

function layer() {
  let element = document.getElementById('motion-layer');
  if (!element) {
    element = document.createElement('div');
    element.id = 'motion-layer';
    element.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:60;overflow:hidden';
    document.body.append(element);
  }
  return element;
}

const visible = (rect: DOMRect) =>
  rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;

/**
 * Flies a value from one place to another. The destination is hidden until the
 * value lands, so it looks as if it arrived there.
 */
export function fly(from: DOMRect, to: DOMRect, text: string, destination?: Element | null, delay = 0) {
  if (!visible(from) && !visible(to)) return;
  const chip = document.createElement('div');
  chip.textContent = text;
  chip.style.cssText = [
    'position:absolute',
    'left:0',
    'top:0',
    'padding:1px 6px',
    'border-radius:5px',
    'background:#dff46c',
    'color:#173f2b',
    'font:700 12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
    'white-space:nowrap',
    'box-shadow:0 6px 18px rgba(10,30,20,.35),0 0 0 3px rgba(223,244,108,.3)',
    'opacity:0',
  ].join(';');
  layer().append(chip);
  const width = chip.offsetWidth;
  const height = chip.offsetHeight;
  const start = { x: from.left + from.width / 2 - width / 2, y: from.top + from.height / 2 - height / 2 };
  const end = { x: to.left + to.width / 2 - width / 2, y: to.top + to.height / 2 - height / 2 };
  // A gentle arc reads as "moving to", rather than sliding.
  const lift = Math.min(60, Math.hypot(end.x - start.x, end.y - start.y) / 4);
  const middle = { x: (start.x + end.x) / 2, y: Math.min(start.y, end.y) - lift };
  const animation = chip.animate(
    [
      { transform: `translate(${start.x}px, ${start.y}px) scale(1)`, opacity: 1 },
      { transform: `translate(${middle.x}px, ${middle.y}px) scale(1.12)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${end.x}px, ${end.y}px) scale(1)`, opacity: 1 },
    ],
    { duration: FLIGHT_MS, delay, easing: 'cubic-bezier(.45,.05,.3,1)', fill: 'both' },
  );
  animation.onfinish = () => chip.remove();
  animation.oncancel = () => chip.remove();
  if (destination instanceof HTMLElement)
    destination.animate([{ opacity: 0 }, { opacity: 0, offset: 0.92 }, { opacity: 1 }], {
      duration: FLIGHT_MS + delay,
    });
}

/** Fades out a copy of something that has just disappeared, where it was. */
export function ghost(clone: HTMLElement, rect: DOMRect) {
  if (!visible(rect)) return;
  clone.removeAttribute('data-exit');
  clone.removeAttribute('data-anchor');
  for (const inner of clone.querySelectorAll('[data-anchor],[data-exit]')) {
    inner.removeAttribute('data-anchor');
    inner.removeAttribute('data-exit');
  }
  Object.assign(clone.style, {
    position: 'absolute',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    boxSizing: 'border-box',
    paddingLeft: clone.style.paddingLeft,
  });
  layer().append(clone);
  const animation = clone.animate(
    [
      { opacity: 1, transform: 'scale(1)' },
      { opacity: 0, transform: 'scale(.94) translateY(-4px)' },
    ],
    { duration: EXIT_MS, easing: 'ease-in', fill: 'forwards' },
  );
  animation.onfinish = () => clone.remove();
}

/** Removes any animation still on screen, as when animations are turned off. */
export function clearMotion() {
  document.getElementById('motion-layer')?.replaceChildren();
}
