import React from 'react';

interface KpiCardProps {
  label: string;
  value: number | string;
  sublabel?: string;
  dotColor?: string;
  active?: boolean;
  onClick?: () => void;
  title?: string;
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  sublabel,
  dotColor,
  active = false,
  onClick,
  title,
}) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      title={title}
      style={active ? { borderColor: 'var(--tec-primary)' } : undefined}
      className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
        active
          ? 'ring-2 ring-blue-600/25 shadow-sm'
          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
        {dotColor && (
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: dotColor }}
          />
        )}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
        {value}
      </div>
      {sublabel && (
        <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate mt-0.5">
          {sublabel}
        </div>
      )}
    </Tag>
  );
};
