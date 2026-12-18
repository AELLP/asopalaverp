import React from 'react';
import { cn } from '@/lib/utils';

export interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  subValue?: React.ReactNode;
  badge?: string;
  badgeColor?: 'emerald' | 'amber' | 'blue' | 'rose' | 'neutral';
  statusText?: React.ReactNode;
  statusDotColor?: string;
  icon?: React.ElementType;
  className?: string;
  onClick?: () => void;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  subValue,
  badge,
  badgeColor = 'neutral',
  statusText,
  statusDotColor,
  icon: Icon,
  className,
  onClick,
}) => {
  const badgeClasses: Record<string, string> = {
    emerald: 'bg-emerald-500/10 text-emerald-700 dark:text-[#3ecf8e] border-emerald-500/20',
    amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20',
    blue: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
    rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20',
    neutral: 'bg-slate-100 dark:bg-[#202024] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-[#2e2e32]',
  };

  const isExceptionBadge = Boolean(badge && (badgeColor === 'amber' || badgeColor === 'rose'));

  return (
    <div
      onClick={onClick}
      className={cn(
        'p-3.5 sm:p-4 rounded-[8px] bg-white dark:bg-[#141414] border border-slate-200/90 dark:border-[#242424]',
        'space-y-1 font-sans transition-colors duration-150 select-none min-w-0 overflow-hidden',
        'hover:border-slate-300 dark:hover:border-[#343434]',
        onClick && 'cursor-pointer',
        className
      )}
    >
      {/* Top Header: Clean SAP KPI Label & Quiet Icon / Exception Indicator */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-[11.5px] font-medium text-slate-500 dark:text-[#8c8c8c] truncate tracking-tight">
          {label}
        </span>
        {isExceptionBadge ? (
          <span
            className={cn(
              'px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-mono border font-medium shrink-0 whitespace-nowrap uppercase',
              badgeClasses[badgeColor]
            )}
          >
            {badge}
          </span>
        ) : Icon ? (
          <Icon className="w-3.5 h-3.5 text-slate-400 dark:text-[#6b6b6b] shrink-0" />
        ) : null}
      </div>

      {/* Main Metric Value */}
      <div
        title={typeof value === 'string' || typeof value === 'number' ? String(value) : undefined}
        className="text-[19px] sm:text-[21px] font-semibold font-mono text-slate-900 dark:text-[#EDEDED] tabular-nums tracking-tight truncate leading-snug"
      >
        {value}
      </div>

      {/* Concise Single-Line Footer Metadata */}
      {(subValue || statusText) && (
        <div className="text-[11px] text-slate-500 dark:text-[#808080] font-sans truncate flex items-center gap-1.5">
          {isExceptionBadge && statusDotColor && (
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: statusDotColor }}
            />
          )}
          <span className="truncate">{statusText || subValue}</span>
        </div>
      )}
    </div>
  );
};
