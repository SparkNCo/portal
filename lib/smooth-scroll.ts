const DURATION_MS = 700;

// Scrolls the page to `element`, easing in and out: gentler than the browser's
// own smooth scroll over a long way. Follows the element if the page changes
// meanwhile, and lets go as soon as the user scrolls. People who ask their
// system for less motion get there directly. Returns how to stop it.
export function smoothScrollTo(element: HTMLElement, offsetTop = 0): () => void {
  const targetY = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    return Math.max(0, Math.min(max, element.getBoundingClientRect().top + window.scrollY - offsetTop));
  };

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    window.scrollTo({ top: targetY(), behavior: "instant" });
    return () => {};
  }

  const from = window.scrollY;
  const start = performance.now();
  let frame = 0;
  const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    events.forEach((name) => window.removeEventListener(name, stop));
  };
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - start) / DURATION_MS));
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    window.scrollTo({ top: from + (targetY() - from) * eased, behavior: "instant" });
    if (t < 1) {
      frame = requestAnimationFrame(step);
    } else {
      stop();
    }
  };
  events.forEach((name) => window.addEventListener(name, stop, { passive: true }));
  frame = requestAnimationFrame(step);
  return stop;
}
