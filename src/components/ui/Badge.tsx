import { cn } from '../../lib/utils';
import React from 'react';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  className?: string;
}

export const Badge = ({ children, variant = 'neutral', className }: BadgeProps) => {
  const variants = {
    success: "bg-success-bg text-emerald-800 border-emerald-200",
    warning: "bg-warning-bg text-amber-900 border-amber-200",
    danger: "bg-danger-bg text-red-800 border-red-200",
    info: "bg-blue-50 text-blue-800 border-blue-200",
    neutral: "bg-gray-100 text-gray-600 border-gray-200",
  };

  return (
    <span className={cn(
      "status-badge border inline-flex items-center",
      variants[variant],
      className
    )}>
      {children}
    </span>
  );
};
