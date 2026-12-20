import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { cn, triggerHaptic } from '@/lib/utils';

export interface StudioSelectOption {
  value: string | number;
  label: string;
}

export interface StudioSelectProps {
  value: string | number;
  onChange: (value: string) => void;
  options: StudioSelectOption[];
  size?: 'xs' | 'sm' | 'md';
  placement?: 'bottom' | 'top';
  align?: 'left' | 'right';
  mono?: boolean;
  icon?: React.ReactNode;
  ariaLabel?: string;
  title?: string;
  className?: string;
  menuClassName?: string;
  fullWidth?: boolean;
}

/**
 * Supabase Studio / erpskill.md compliant dropdown selector.
 * Replaces native OS `<select>` menus with a 1px-hairline #1f1f1f floating overlay
 * featuring #3ecf8e active checks and zero double-caret artifacts.
 */
export const StudioSelect: React.FC<StudioSelectProps> = ({
  value,
  onChange,
  options,
  size = 'sm',
  placement = 'bottom',
  align = 'left',
  mono = false,
  icon,
  ariaLabel,
  title,
  className,
  menuClassName,
  fullWidth = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  const activeOption = options.find((o) => String(o.value) === String(value)) || options[0];

  const sizeClasses = {
    xs: 'h-8 sm:h-7 px-2.5 text-xs',
    sm: 'h-9 sm:h-8 px-2.5 text-xs',
    md: 'h-10 sm:h-9 px-3 text-xs',
  };

  return (
    <div
      ref={containerRef}
      className={cn('relative inline-block select-none', fullWidth && 'w-full', className)}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        title={title}
        onClick={() => {
          triggerHaptic('selection');
          setIsOpen((prev) => !prev);
        }}
        className={cn(
          'inline-flex items-center justify-between gap-2 rounded-[6px] border transition-colors cursor-pointer whitespace-nowrap shadow-2xs font-medium',
          sizeClasses[size],
          fullWidth && 'w-full',
          mono ? 'font-mono tabular-nums' : 'font-sans',
          isOpen
            ? 'bg-slate-50 dark:bg-[#202020] border-[#3ecf8e]/60 text-slate-900 dark:text-[#ededed]'
            : 'bg-white dark:bg-[#18181a] border-slate-200 dark:border-[#2e2e2e] hover:border-slate-300 dark:hover:border-[#383838] text-slate-900 dark:text-[#ededed]'
        )}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="shrink-0 text-slate-400 dark:text-[#707070]">{icon}</span>}
          <span className="truncate">{activeOption?.label ?? String(value)}</span>
        </span>
        <ChevronDown
          className={cn(
            'w-3.5 h-3.5 text-slate-400 dark:text-[#888888] shrink-0 transition-transform duration-150',
            isOpen && 'rotate-180 text-[#3ecf8e]'
          )}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className={cn(
            'absolute z-50 min-w-full w-max max-w-[260px] rounded-[8px] bg-white dark:bg-[#1f1f1f] border border-slate-200 dark:border-[#2e2e2e] shadow-2xl overflow-hidden py-1 animate-in fade-in zoom-in-95 duration-100',
            placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
            align === 'right' ? 'right-0' : 'left-0',
            menuClassName
          )}
        >
          <div className="max-h-60 overflow-y-auto p-1 space-y-0.5">
            {options.map((opt) => {
              const isSelected = String(opt.value) === String(value);
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    triggerHaptic('selection');
                    onChange(String(opt.value));
                    setIsOpen(false);
                  }}
                  className={cn(
                    'w-full flex items-center justify-between gap-3 px-2.5 py-1.5 min-h-[34px] rounded-[6px] text-xs text-left transition-colors cursor-pointer whitespace-nowrap',
                    mono ? 'font-mono tabular-nums' : 'font-sans',
                    isSelected
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] font-medium'
                      : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-[#262626] hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#3ecf8e] shrink-0 stroke-[2.5]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default StudioSelect;
