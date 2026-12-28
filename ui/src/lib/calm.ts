/** True when nothing may move: the person's choice and prefers-reduced-motion, both kept in the attribute by painel/movimento.ts. */
export const calm = () => typeof document !== 'undefined' && document.documentElement.dataset.movimento === 'desligado';
