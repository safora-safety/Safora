import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl';
}

let openModalCount = 0;
let previousBodyOverflow = '';
const modalStack: Array<{ id: number; onClose: () => void }> = [];
let nextModalId = 1;

export function useModalRegistration(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const modalId = nextModalId++;
    const entry = { id: modalId, onClose: () => onCloseRef.current() };
    modalStack.push(entry);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const top = modalStack[modalStack.length - 1];
        if (top && top.id === modalId) {
          e.stopPropagation();
          entry.onClose();
        }
      }
    };

    if (openModalCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openModalCount++;
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      const idx = modalStack.findIndex((m) => m.id === modalId);
      if (idx !== -1) modalStack.splice(idx, 1);
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return onCloseRef;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'lg',
}) => {
  const onCloseRef = useModalRegistration(isOpen, onClose);

  if (!isOpen || typeof document === 'undefined') return null;

  const widthMap = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl',
    '4xl': 'max-w-4xl',
  };

  return createPortal(
    <div
      className="fixed inset-0 m-0 z-[10000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0"
        onClick={() => onCloseRef.current()}
        aria-hidden="true"
      />
      <div
        className={`relative w-full ${widthMap[maxWidth]} rounded-2xl bg-obsidian-850 border border-white/10 shadow-2xl p-6 z-10 max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-center justify-between pb-4 border-b border-white/10 shrink-0">
          <h3 className="text-lg font-bold text-white tracking-wide">{title}</h3>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-obsidian-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 overflow-y-auto pr-1">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};
