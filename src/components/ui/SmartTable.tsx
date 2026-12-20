import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  Columns,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Copy,
  Check,
  Download,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import { cn, formatINR, triggerHaptic } from '@/lib/utils';
import { showToast } from '@/components/ui/ToastContainer';
import { matchesSmartSearch } from '@/lib/smartSearch';

export interface SmartColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'center' | 'right';
  sortable?: boolean;
  defaultHidden?: boolean;
  sortValue?: (row: T) => string | number;
  exportValue?: (row: T) => string | number;
  render: (row: T, index: number) => React.ReactNode;
  className?: string;
}

export interface SmartFilterGroup<T> {
  label: string;
  options: Array<{
    key: string;
    label: string;
    predicate: (row: T) => boolean;
  }>;
}

export interface SmartTableSubtotal {
  label?: string;
  primaryValue?: string;
  secondaryItems?: Array<{ label: string; value: string; tone?: 'emerald' | 'sky' | 'amber' | 'rose' | 'neutral' }>;
}

interface SmartTableProps<T> {
  data: T[];
  columns: SmartColumn<T>[];
  rowKey: (row: T, index: number) => string;
  searchPlaceholder?: string;
  searchText?: (row: T) => string;
  filterGroups?: SmartFilterGroup<T>[];
  computeSubtotal?: (filteredRows: T[]) => SmartTableSubtotal;
  onRowClick?: (row: T) => void;
  defaultPageSize?: number;
  exportFilename?: string;
  emptyMessage?: string;
  title?: string;
  subtitle?: string;
  rightHeaderSlot?: React.ReactNode;
  mobileCardRender?: (row: T, index: number) => React.ReactNode;
}

export function SmartTable<T>({
  data,
  columns,
  rowKey,
  searchPlaceholder = 'Search rows...',
  searchText,
  filterGroups = [],
  computeSubtotal,
  onRowClick,
  defaultPageSize = 15,
  exportFilename = 'asopalav_export.csv',
  emptyMessage = 'No matching records found.',
  title,
  subtitle,
  rightHeaderSlot,
  mobileCardRender,
}: SmartTableProps<T>) {
  const [query, setQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<number, string>>({});
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    columns.forEach((c) => {
      if (c.defaultHidden) initial.add(c.key);
    });
    return initial;
  });
  const [isColPickerOpen, setIsColPickerOpen] = useState(false);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [copied, setCopied] = useState(false);

  const colPickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (colPickerRef.current && !colPickerRef.current.contains(e.target as Node)) {
        setIsColPickerOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.has(c.key)),
    [columns, hiddenCols]
  );

  // 1. Filter by search + custom filter groups
  const filteredRows = useMemo(() => {
    const q = query.toLowerCase().trim();
    return data.filter((row) => {
      // Custom filter groups
      for (let i = 0; i < filterGroups.length; i++) {
        const selectedKey = activeFilters[i];
        if (selectedKey && selectedKey !== 'ALL') {
          const opt = filterGroups[i].options.find((o) => o.key === selectedKey);
          if (opt && !opt.predicate(row)) return false;
        }
      }
      // A-to-Z universal search across row fields, formatted amounts, dates, and column values
      if (q) {
        const colValues = columns
          .map((c) => (c.exportValue ? String(c.exportValue(row) ?? '') : ''))
          .filter(Boolean)
          .join(' ');
        const extra = [searchText ? searchText(row) : '', colValues].filter(Boolean).join(' ');
        if (!matchesSmartSearch(query, row, extra)) return false;
      }
      return true;
    });
  }, [data, query, activeFilters, filterGroups, searchText]);

  // 2. Sort filtered rows
  const sortedRows = useMemo(() => {
    if (!sortCol) return filteredRows;
    const colDef = columns.find((c) => c.key === sortCol);
    if (!colDef || !colDef.sortValue) return filteredRows;

    const copy = [...filteredRows];
    copy.sort((a, b) => {
      const va = colDef.sortValue!(a);
      const vb = colDef.sortValue!(b);
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      const sa = String(va ?? '');
      const sb = String(vb ?? '');
      return sortDir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
    return copy;
  }, [filteredRows, sortCol, sortDir, columns]);

  // 3. Subtotal calculated across ALL filtered rows (all pages)
  const subtotal = useMemo(() => {
    return computeSubtotal ? computeSubtotal(filteredRows) : null;
  }, [filteredRows, computeSubtotal]);

  // 4. Paginate
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, safePage, pageSize]);

  const handleSort = (key: string) => {
    if (sortCol === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(key);
      setSortDir('desc');
    }
    setCurrentPage(1);
  };

  const toggleColumn = (key: string) => {
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else if (visibleColumns.length > 1) {
        next.add(key);
      }
      return next;
    });
  };

  const resetColumns = () => {
    const initial = new Set<string>();
    columns.forEach((c) => {
      if (c.defaultHidden) initial.add(c.key);
    });
    setHiddenCols(initial);
  };

  const buildRowsText = (delimiter: '\t' | ',') => {
    const escapeCell = (val: string | number) => {
      const s = String(val ?? '');
      if (delimiter === ',') {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s.replace(/[\t\n\r]+/g, ' ');
    };
    const header = visibleColumns.map((c) => escapeCell(c.label)).join(delimiter);
    const body = sortedRows
      .map((row) =>
        visibleColumns
          .map((c) => {
            if (c.exportValue) return escapeCell(c.exportValue(row));
            if (c.sortValue) return escapeCell(c.sortValue(row));
            return '';
          })
          .join(delimiter)
      )
      .join('\n');
    return `${header}\n${body}`;
  };

  const handleCopy = () => {
    triggerHaptic('success');
    const tsv = buildRowsText('\t');
    try {
      navigator.clipboard?.writeText(tsv)?.catch(() => {});
    } catch (_) {}
    setCopied(true);
    showToast({
      type: 'success',
      title: 'Copied Rows',
      message: `Copied ${sortedRows.length} rows (${visibleColumns.length} columns).`,
    });
    setTimeout(() => setCopied(false), 2000);
  };

  const handleExport = () => {
    triggerHaptic('success');
    const csv = buildRowsText(',');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = exportFilename;
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast({
      type: 'success',
      title: 'Exported CSV',
      message: `Saved ${sortedRows.length} rows to ${exportFilename}.`,
    });
  };

  return (
    <div className="rounded-[12px] bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#242424] shadow-2xs overflow-hidden">
      {/* Header / Title Bar */}
      {(title || rightHeaderSlot) && (
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#242424] bg-slate-50/60 dark:bg-[#18181a] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            {title && (
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white font-sans uppercase tracking-wide">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-[11px] text-slate-500 dark:text-[#888888] mt-0.5">{subtitle}</p>
            )}
          </div>
          {rightHeaderSlot}
        </div>
      )}

      {/* Smart Toolbar: Search + Filters + Hide/View Columns + Copy/CSV */}
      <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-[#222222] bg-white dark:bg-[#161618] flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[200px]">
          {/* Smart Search */}
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder={searchPlaceholder}
              className="w-full h-8 bg-slate-50 dark:bg-[#1f1f22] border border-slate-200 dark:border-[#2c2c30] rounded-[6px] pl-8 pr-3 text-xs text-slate-800 dark:text-[#EDEDED] placeholder-slate-400 outline-hidden focus:border-[#3ecf8e]"
            />
          </div>

          {/* Filter Pill Groups */}
          {filterGroups.map((group, idx) => (
            <div
              key={group.label}
              className="flex items-center gap-1 bg-slate-100 dark:bg-[#1f1f22] p-0.5 rounded-[6px] border border-slate-200 dark:border-[#2c2c30]"
            >
              <button
                type="button"
                onClick={() => {
                  setActiveFilters((prev) => ({ ...prev, [idx]: 'ALL' }));
                  setCurrentPage(1);
                }}
                className={cn(
                  'px-2 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors',
                  !activeFilters[idx] || activeFilters[idx] === 'ALL'
                    ? 'bg-white dark:bg-[#2d2d32] text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                )}
              >
                All
              </button>
              {group.options.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setActiveFilters((prev) => ({ ...prev, [idx]: opt.key }));
                    setCurrentPage(1);
                  }}
                  className={cn(
                    'px-2 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors',
                    activeFilters[idx] === opt.key
                      ? 'bg-white dark:bg-[#2d2d32] text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          ))}
        </div>

        {/* Right Controls: Columns Hide/View, Copy, CSV */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="relative" ref={colPickerRef}>
            <button
              type="button"
              onClick={() => setIsColPickerOpen((o) => !o)}
              className="h-8 px-2.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1c1c1f] hover:bg-slate-100 dark:hover:bg-[#252528] text-slate-700 dark:text-[#d0d0d0] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer"
              title="Show or hide table columns"
            >
              <Columns className="w-3.5 h-3.5 text-slate-400" />
              <span>
                Columns ({visibleColumns.length}/{columns.length})
              </span>
            </button>

            {isColPickerOpen && (
              <div className="absolute right-0 mt-1.5 w-52 rounded-[8px] bg-white dark:bg-[#1b1b1e] border border-slate-200 dark:border-[#2e2e32] shadow-xl z-40 p-2 space-y-1">
                <div className="flex items-center justify-between px-1.5 pb-1.5 border-b border-slate-100 dark:border-[#26262a]">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                    Show / Hide Columns
                  </span>
                  <button
                    type="button"
                    onClick={resetColumns}
                    className="text-[10px] text-[#3ecf8e] hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    Reset
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {columns.map((col) => {
                    const checked = !hiddenCols.has(col.key);
                    return (
                      <label
                        key={col.key}
                        className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-50 dark:hover:bg-[#242428] cursor-pointer text-xs text-slate-700 dark:text-zinc-300"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(col.key)}
                          className="accent-[#3ecf8e] rounded cursor-pointer"
                        />
                        <span className="truncate">{col.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="h-9 sm:h-8 px-2.5 rounded-[6px] border border-slate-200 dark:border-[#2e2e2e] bg-slate-50 dark:bg-[#1c1c1f] hover:bg-slate-100 dark:hover:bg-[#252528] text-slate-700 dark:text-[#d0d0d0] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
            title="Copy filtered rows to clipboard"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#3ecf8e]" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleExport}
            className="h-9 sm:h-8 px-2.5 rounded-[6px] bg-[#3ecf8e]/15 hover:bg-[#3ecf8e]/25 border border-[#3ecf8e]/30 text-emerald-700 dark:text-[#3ecf8e] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            title="Download filtered rows as CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">CSV</span>
          </button>
        </div>
      </div>

      {/* Live Subtotal Banner (Calculated Across ALL Filtered Rows Across ALL Pages) */}
      {subtotal && (
        <div className="px-4 py-2 border-b border-slate-200/80 dark:border-[#222222] bg-slate-50/80 dark:bg-[#19191b] flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#888888]">
              {subtotal.label || 'Filtered Subtotal'}:
            </span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              {sortedRows.length} rows
            </span>
            {subtotal.primaryValue && (
              <>
                <span className="text-slate-300 dark:text-[#333]">|</span>
                <span className="font-mono font-bold text-[#3ecf8e] text-sm">
                  {subtotal.primaryValue}
                </span>
              </>
            )}
          </div>
          {subtotal.secondaryItems && subtotal.secondaryItems.length > 0 && (
            <div className="flex items-center gap-3 flex-wrap font-mono text-[11px]">
              {subtotal.secondaryItems.map((item) => (
                <span key={item.label} className="text-slate-500 dark:text-[#999999]">
                  {item.label}:{' '}
                  <strong
                    className={cn(
                      item.tone === 'emerald'
                        ? 'text-[#3ecf8e]'
                        : item.tone === 'sky'
                        ? 'text-sky-400'
                        : item.tone === 'amber'
                        ? 'text-amber-500'
                        : item.tone === 'rose'
                        ? 'text-rose-400'
                        : 'text-slate-900 dark:text-white'
                    )}
                  >
                    {item.value}
                  </strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Mobile Card Feed (when mobileCardRender provided) */}
      {mobileCardRender && (
        <div className="sm:hidden p-3 space-y-2.5">
          {paginatedRows.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs">{emptyMessage}</div>
          ) : (
            paginatedRows.map((row, idx) => (
              <div
                key={rowKey(row, (safePage - 1) * pageSize + idx)}
                onClick={() => onRowClick && onRowClick(row)}
                className={cn(onRowClick && 'cursor-pointer')}
              >
                {mobileCardRender(row, (safePage - 1) * pageSize + idx)}
              </div>
            ))
          )}
        </div>
      )}

      {/* Table Body */}
      <div className={cn(mobileCardRender ? 'hidden sm:block overflow-x-auto' : 'overflow-x-auto')}>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-[#242424] bg-slate-50/75 dark:bg-[#1a1a1c] text-[11px] font-mono uppercase text-slate-500 dark:text-[#7a7a7a]">
              {visibleColumns.map((col) => (
                <th
                  key={col.key}
                  onClick={() => col.sortable && col.sortValue && handleSort(col.key)}
                  className={cn(
                    'py-2.5 px-3 font-semibold whitespace-nowrap select-none',
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                      ? 'text-center'
                      : 'text-left',
                    col.sortable && col.sortValue && 'cursor-pointer hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  <span className="inline-flex items-center gap-1">
                    <span>{col.label}</span>
                    {col.sortable &&
                      col.sortValue &&
                      (sortCol === col.key ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-[#3ecf8e]" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-[#3ecf8e]" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-35" />
                      ))}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#202022] font-sans">
            {paginatedRows.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length} className="py-10 text-center text-slate-400 text-xs">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginatedRows.map((row, idx) => (
                <tr
                  key={rowKey(row, (safePage - 1) * pageSize + idx)}
                  onClick={() => onRowClick && onRowClick(row)}
                  className={cn(
                    'hover:bg-slate-50/70 dark:hover:bg-[#1c1c20] transition-colors',
                    onRowClick && 'cursor-pointer'
                  )}
                >
                  {visibleColumns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        'py-2.5 px-3 whitespace-nowrap',
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-left',
                        col.className
                      )}
                    >
                      {col.render(row, (safePage - 1) * pageSize + idx)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#18181a] border-t border-slate-200 dark:border-[#242424] flex items-center justify-between flex-wrap gap-2 text-xs">
        <div className="flex items-center gap-3 text-slate-500 dark:text-[#888888]">
          <span>
            Showing{' '}
            <strong className="text-slate-800 dark:text-white font-mono">
              {sortedRows.length > 0 ? (safePage - 1) * pageSize + 1 : 0}
            </strong>{' '}
            to{' '}
            <strong className="text-slate-800 dark:text-white font-mono">
              {Math.min(safePage * pageSize, sortedRows.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-slate-800 dark:text-white font-mono">{sortedRows.length}</strong>
          </span>

          <div className="flex items-center gap-1.5">
            <span>Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="bg-white dark:bg-[#222226] border border-slate-200 dark:border-[#303036] rounded px-1.5 py-0.5 text-xs font-mono text-slate-800 dark:text-white"
            >
              <option value={10}>10</option>
              <option value={15}>15</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-1 font-mono">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            className="px-2 py-1 rounded bg-white dark:bg-[#222226] border border-slate-200 dark:border-[#303036] disabled:opacity-40 cursor-pointer flex items-center gap-0.5"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prev
          </button>
          <span className="px-2.5 py-1 font-medium text-slate-700 dark:text-zinc-300">
            Page {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            className="px-2 py-1 rounded bg-white dark:bg-[#222226] border border-slate-200 dark:border-[#303036] disabled:opacity-40 cursor-pointer flex items-center gap-0.5"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
