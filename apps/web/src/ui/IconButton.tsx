import type { LucideIcon } from 'lucide-react';
import { Button, type ButtonProps } from './Button';
import { cn } from '@/lib/utils';

interface IconButtonProps extends Omit<ButtonProps, 'children' | 'aria-label'> {
  icon: LucideIcon;
  /** Required: an icon-only control has no other name. */
  label: string;
}

export function IconButton({ icon: Icon, label, className, ...rest }: IconButtonProps) {
  return (
    <Button
      aria-label={label}
      title={label}
      className={cn('w-11 px-0', rest.size === 'sm' && 'w-9', className)}
      {...rest}
    >
      <Icon aria-hidden className="size-[18px]" strokeWidth={1.6} />
    </Button>
  );
}
