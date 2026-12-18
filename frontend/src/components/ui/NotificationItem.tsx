import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Info } from 'lucide-react';
import type { NotificationItem as NotificationRecord } from '@/services/notificationService';
import { cn } from '@/lib/utils';

export interface NotificationItemCardProps {
  notification: NotificationRecord;
  onClick?: () => void;
  className?: string;
}

export function NotificationItemCard({
  notification: n,
  onClick,
  className,
}: NotificationItemCardProps): React.JSX.Element {
  const isWarning =
    n.type === 'discrepancy_declared' ||
    n.type === 'discrepancy_rejected' ||
    n.type === 'router_unreachable' ||
    n.type === 'walled_garden_sync_failed' ||
    n.type === 'payment_failed' ||
    n.type === 'withdrawal_rejected' ||
    n.type === 'ticket_revoked' ||
    n.type === 'ticket_expired';

  const isSuccess =
    n.type === 'discrepancy_resolved' ||
    n.type === 'payment_confirmed' ||
    n.type === 'withdrawal_paid' ||
    n.type === 'withdrawal_approved' ||
    n.type === 'batch_assigned' ||
    n.type === 'ticket_first_used' ||
    n.type === 'router_restored';

  const isPending = n.type === 'discrepancy_in_review' || n.type === 'withdrawal_requested';

  return (
    <div
      onClick={onClick}
      className={cn(
        'group p-3.5 hover:bg-[#F5F6F8] transition-colors cursor-pointer flex gap-3',
        !n.isRead && 'bg-[#FFF4EB]/55',
        className
      )}
    >
      <div className="shrink-0 mt-0.5">
        {isWarning ? (
          <div className="w-8 h-8 rounded-full bg-[#FFF9E8] border border-[#FDE097] text-[#8A5B00] flex items-center justify-center">
            <AlertTriangle className="w-4 h-4" />
          </div>
        ) : isSuccess ? (
          <div className="w-8 h-8 rounded-full bg-[#ECFDF3] border border-emerald-200/70 text-[#15803D] flex items-center justify-center">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        ) : isPending ? (
          <div className="w-8 h-8 rounded-full bg-[#FFF4EB] border border-[#FBC9A2] text-[#F07824] flex items-center justify-center">
            <Clock className="w-4 h-4" />
          </div>
        ) : (
          <div className="w-8 h-8 rounded-full bg-[#F5F6F8] border border-[#E8EAED] text-[#52525B] flex items-center justify-center">
            <Info className="w-4 h-4" />
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p
            className={cn(
              'text-[12.5px] leading-snug truncate',
              !n.isRead ? 'font-semibold text-[#171717]' : 'font-medium text-[#52525B]'
            )}
          >
            {n.title}
          </p>
          {!n.isRead && (
            <span className="w-2 h-2 rounded-full bg-[#F07824] shrink-0 ring-2 ring-[#F07824]/20" />
          )}
        </div>
        <p className="text-[11.5px] text-[#6B7280] line-clamp-2 mt-0.5 leading-relaxed">
          {n.message}
        </p>
        <span className="text-[10.5px] text-[#9CA3AF] font-medium mt-1 block tabular-nums">
          {new Date(n.createdAt).toLocaleDateString('fr-FR', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      </div>
    </div>
  );
}
