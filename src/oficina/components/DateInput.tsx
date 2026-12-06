import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { getTodayFormatted, formatDateDDMMYYYY } from '../types';

interface DateInputProps {
  value: string;
  onChange: (val: string) => void;
  onCommit?: (val: string) => void;
  onCancel?: () => void;
  placeholder?: string;
  className?: string;
  compact?: boolean;
  autoFocus?: boolean;
}

const MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const WEEKDAYS_PT = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function parseDateParts(val: string): { day: number; month: number; year: number } | null {
  const clean = (val || '').trim();
  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const year = parseInt(iso[1], 10);
    const month = parseInt(iso[2], 10);
    const day = parseInt(iso[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month, year };
    }
  }
  const full = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (full) {
    const day = parseInt(full[1], 10);
    const month = parseInt(full[2], 10);
    const yr = parseInt(full[3], 10);
    const year = yr < 100 ? 2000 + yr : yr;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month, year };
    }
  }
  const short = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (short) {
    const day = parseInt(short[1], 10);
    const month = parseInt(short[2], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month, year: new Date().getFullYear() };
    }
  }
  return null;
}

function formatParts(day: number, month: number, year: number): string {
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

function maskTypedDate(raw: string, prev: string): string {
  // Handle ISO paste like 2026-12-01
  const isoPaste = raw.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoPaste) {
    return `${isoPaste[3].padStart(2, '0')}/${isoPaste[2].padStart(2, '0')}/${isoPaste[1]}`;
  }

  // Allow deleting freely without fighting slashes
  if (raw.length < prev.length) {
    return raw.replace(/[^0-9/]/g, '').slice(0, 10);
  }

  // Keep user-typed slash after 1 or 2 digits (e.g. "5/" -> "05/", "12/" -> "12/")
  const singleDaySlash = raw.match(/^(\d)\/$/);
  if (singleDaySlash) {
    return `0${singleDaySlash[1]}/`;
  }
  const daySlash = raw.match(/^(\d{2})\/$/);
  if (daySlash) {
    return `${daySlash[1]}/`;
  }
  const singleMonthSlash = raw.match(/^(\d{2})\/(\d)\/$/);
  if (singleMonthSlash) {
    return `${singleMonthSlash[1]}/0${singleMonthSlash[2]}/`;
  }
  const monthSlash = raw.match(/^(\d{2})\/(\d{2})\/$/);
  if (monthSlash) {
    return `${monthSlash[1]}/${monthSlash[2]}/`;
  }

  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export const DateInput: React.FC<DateInputProps> = ({
  value,
  onChange,
  onCommit,
  onCancel,
  placeholder = 'DD/MM/AAAA',
  className = '',
  compact = false,
  autoFocus = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);

  const initialParsed = parseDateParts(value);
  const now = new Date();
  const [viewMonth, setViewMonth] = useState<number>(
    initialParsed ? initialParsed.month - 1 : now.getMonth()
  );
  const [viewYear, setViewYear] = useState<number>(
    initialParsed ? initialParsed.year : now.getFullYear()
  );

  // Only sync calendar month/year when opening or when closed and external value changes
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (justOpened || !isOpen) {
      const parsed = parseDateParts(value);
      if (parsed) {
        setViewMonth(parsed.month - 1);
        setViewYear(parsed.year);
      }
    }
  }, [value, isOpen]);

  const updatePopoverPosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const calWidth = 276;
    const calHeight = 324;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= calHeight || rect.top < calHeight
        ? Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - calHeight - 8))
        : Math.max(8, rect.top - calHeight - 6);
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - calWidth - 8));
    setPopoverPos({ top, left });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();

    const handleScrollOrResize = () => updatePopoverPosition();
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [isOpen, updatePopoverPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inContainer = containerRef.current?.contains(target);
      const inPopover = popoverRef.current?.contains(target);
      if (!inContainer && !inPopover) {
        setIsOpen(false);
        if (compact && onCommit) {
          const normalized = formatDateDDMMYYYY(value);
          if (normalized !== value) onChange(normalized);
          onCommit(normalized);
        }
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, compact, onCommit, value, onChange]);

  const toggleCalendar = () => {
    if (!isOpen) {
      updatePopoverPosition();
    }
    setIsOpen(prev => !prev);
  };

  const finalizeTypedValue = (rawVal: string) => {
    const normalized = formatDateDDMMYYYY(rawVal);
    if (normalized !== rawVal) {
      onChange(normalized);
    }
    return normalized;
  };

  const handleSelectDay = (day: number) => {
    const formatted = formatParts(day, viewMonth + 1, viewYear);
    onChange(formatted);
    setIsOpen(false);
    if (onCommit) onCommit(formatted);
  };

  const handleSelectToday = () => {
    const today = getTodayFormatted();
    onChange(today);
    setIsOpen(false);
    if (onCommit) onCommit(today);
  };

  const handleClear = () => {
    onChange('');
    setIsOpen(false);
    if (onCommit) onCommit('');
  };

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear(y => y - 1);
    } else {
      setViewMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear(y => y + 1);
    } else {
      setViewMonth(m => m + 1);
    }
  };

  const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDayOfMonth; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const selected = parseDateParts(value);
  const todayDay = now.getDate();
  const todayMonth = now.getMonth();
  const todayYear = now.getFullYear();

  const yearOptions: number[] = [];
  for (let y = 2020; y <= 2035; y++) yearOptions.push(y);

  const calendarPopover = isOpen
    ? createPortal(
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left, width: 276 }}
          onMouseDown={e => e.stopPropagation()}
          className="fixed z-[9999] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-3 text-slate-800 dark:text-slate-100 select-none"
        >
          {/* Month / Year Header */}
          <div className="flex items-center justify-between gap-1 mb-2.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              title="Mês anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1">
              <select
                value={viewMonth}
                onChange={e => setViewMonth(Number(e.target.value))}
                className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                {MONTHS_PT.map((m, idx) => (
                  <option key={m} value={idx}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={viewYear}
                onChange={e => setViewYear(Number(e.target.value))}
                className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                {yearOptions.map(y => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              title="Próximo mês"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Weekday Row */}
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400 mb-1">
            {WEEKDAYS_PT.map((w, idx) => (
              <div key={idx} className="py-1">
                {w}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {cells.map((day, idx) => {
              if (!day) return <div key={`empty-${idx}`} />;
              const isSelected =
                selected &&
                selected.day === day &&
                selected.month === viewMonth + 1 &&
                selected.year === viewYear;
              const isToday =
                day === todayDay && viewMonth === todayMonth && viewYear === todayYear;

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => handleSelectDay(day)}
                  className={`h-8 rounded-lg font-bold transition ${
                    isSelected
                      ? 'bg-amber-500 text-white shadow-sm'
                      : isToday
                      ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-200'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          {/* Footer Quick Actions */}
          <div className="flex items-center justify-between pt-2.5 mt-2 border-t border-slate-100 text-xs font-bold">
            <button
              type="button"
              onClick={handleClear}
              className="px-2.5 py-1 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={handleSelectToday}
              className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100"
            >
              Hoje ({getTodayFormatted()})
            </button>
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <div ref={containerRef} className="relative flex items-center">
      <input
        type="text"
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        maxLength={10}
        onChange={e => onChange(maskTypedDate(e.target.value, value))}
        onBlur={e => {
          const related = e.relatedTarget as Node | null;
          if (related && popoverRef.current?.contains(related)) {
            return;
          }
          if (!isOpen) {
            const normalized = finalizeTypedValue(value);
            if (onCommit) onCommit(normalized);
          }
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setIsOpen(false);
            const normalized = finalizeTypedValue(value);
            if (onCommit) onCommit(normalized);
          } else if (e.key === 'Escape') {
            setIsOpen(false);
            if (onCancel) onCancel();
          }
        }}
        className={
          className ||
          (compact
            ? 'w-32 bg-white dark:bg-slate-900 border-2 border-amber-500 rounded-md px-2 py-0.5 pr-7 text-xs font-bold text-slate-900 dark:text-slate-100 shadow-sm focus:outline-none'
            : 'w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 pr-9 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500')
        }
      />
      <button
        type="button"
        onMouseDown={e => e.preventDefault()}
        onClick={toggleCalendar}
        title="Abrir mini calendário"
        className={`absolute right-1.5 text-slate-500 hover:text-amber-600 transition ${
          compact ? 'p-0.5' : 'p-1'
        }`}
      >
        <CalendarIcon className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
      </button>

      {calendarPopover}
    </div>
  );
};
