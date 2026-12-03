import { Check, Circle, Send, UserCheck } from 'lucide-react';

type AppealStatus = 'PENDING_ASSIGNMENT' | 'ASSIGNED' | 'RESOLVED';

export function AppealProgress({ status, closed = false }: { status: AppealStatus; closed?: boolean }) {
  const step = status === 'RESOLVED' ? 2 : status === 'ASSIGNED' ? 1 : 0;
  const steps = [
    { label: 'Phân công', icon: Send },
    { label: 'Xem lại', icon: UserCheck },
    { label: closed ? 'Đã đóng' : 'Kết quả', icon: Circle },
  ];

  return (
    <ol className="appeal-progress" aria-label="Tiến độ kháng nghị">
      {steps.map(({ label, icon: Icon }, index) => (
        <li key={index} aria-current={index === step ? 'step' : undefined}
            className={index < step && !(closed && index === 1) ? 'is-complete' : undefined}>
          <span className="appeal-progress-marker" key={index === step ? 'current' : 'other'}>
            {index < step && !(closed && index === 1) ? <Check size={13} aria-hidden="true" /> : <Icon size={13} aria-hidden="true" />}
          </span>
          <span>{closed && index === 1 ? 'Xem lại' : label}</span>
        </li>
      ))}
    </ol>
  );
}
