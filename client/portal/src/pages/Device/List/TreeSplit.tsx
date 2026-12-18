import { useEffect, useRef, useState, type ReactNode } from 'react';

type Props = {
  open: boolean;
  navigation: ReactNode;
  children: ReactNode;
  onClose: () => void;
};

const initialWidth = 31;
const clamp = (value: number) => Math.max(24, Math.min(value, 53));

export default function TreeSplit({ open, navigation, children, onClose }: Props) {
  const [width, setWidth] = useState(initialWidth);
  const split = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        document.fullscreenElement ||
        document.querySelector(
          '.ant-drawer-open, .ant-modal-wrap:not([style*="display: none"]), .ant-dropdown:not(.ant-dropdown-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)',
        )
      )
        return;
      onClose();
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open, onClose]);

  return (
    <div
      className={'resource-split' + (open ? ' is-open' : '')}
      ref={split}
      style={
        open ? { gridTemplateColumns: `clamp(268px, ${width}%, 54%) 5px minmax(0,1fr)` } : undefined
      }
    >
      {navigation}
      {open && (
        <>
          <div
            tabIndex={0}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整树与详情宽度"
            aria-valuemin={24}
            aria-valuemax={53}
            aria-valuenow={Math.round(width)}
            className="resource-divider"
            onDoubleClick={() => setWidth(initialWidth)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              setWidth((prev) => clamp(prev + (e.key === 'ArrowLeft' ? -2 : 2)));
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!split.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const rect = split.current.getBoundingClientRect();
              setWidth(clamp((100 * (e.clientX - rect.left)) / rect.width));
            }}
          />
          {children}
        </>
      )}
    </div>
  );
}
