import { useLayoutEffect, useRef } from 'react';

/** Cue an explicit navigation change without remounting forms or moving focus. */
export function useWorkspaceTransition(view: string) {
  const panel = useRef<HTMLDivElement>(null);
  const previousView = useRef(view);

  useLayoutEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;

    const node = panel.current;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!node?.animate || preference.matches) return;

    const motion = node.animate([{ opacity: 0.78 }, { opacity: 1 }], {
      duration: 200,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
    });
    const cancel = () => motion.cancel();
    preference.addEventListener('change', cancel);
    return () => {
      cancel();
      preference.removeEventListener('change', cancel);
    };
  }, [view]);

  return panel;
}
