import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const buttonStyles = cva(
  'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border font-medium no-underline transition-colors disabled:cursor-default disabled:opacity-45',
  {
    variants: {
      variant: {
        primary: 'border-brand bg-brand text-on-brand hover:brightness-110',
        secondary: 'border-line bg-panel text-ink hover:bg-soft',
        ghost: 'border-transparent bg-transparent text-ink hover:bg-soft',
        danger: 'border-line bg-panel text-danger hover:bg-soft',
      },
      size: {
        md: 'min-h-11 px-[18px] text-sm',
        sm: 'min-h-9 px-3 text-[13px]',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

type Style = VariantProps<typeof buttonStyles>;

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & Style;

export function Button({ variant, size, className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonStyles({ variant, size }), className)} {...rest} />
  );
}

export type LinkButtonProps = AnchorHTMLAttributes<HTMLAnchorElement> & Style;

/** An anchor that looks like a button (hash routes and links). */
export function LinkButton({ variant, size, className, ...rest }: LinkButtonProps) {
  return <a className={cn(buttonStyles({ variant, size }), className)} {...rest} />;
}
