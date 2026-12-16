// Styled components on animate-ui's primitives (styles from animate-ui's own radix-ui demos, shadcn/ui tokens).
import * as React from 'react';
import { Switch as SwitchP } from '@animate-ui/react/primitives/radix-ui/switch';
import { Select as SelectP } from '@animate-ui/react/primitives/radix-ui/select';
import { Dialog as DialogP } from '@animate-ui/react/primitives/radix-ui/dialog';
import { Accordion as AccordionP } from '@animate-ui/react/primitives/radix-ui/accordion';
import { Tooltip as TooltipP } from '@animate-ui/react/primitives/radix-ui/tooltip';
import { Progress as ProgressP } from '@animate-ui/react/primitives/radix-ui/progress';
import * as TabsP from '@animate-ui/react/primitives/tabs';
import { Button as ButtonP } from '@animate-ui/react/primitives/buttons/button';
import { OTPInput, OTPInputContext, REGEXP_ONLY_DIGITS } from '@animate-ui/react/primitives/input-otp';
import { ChevronsUpDown, Check, X, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

// ---------- Button (animate-ui press spring) ----------
const VARIANT = {
  primary: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs',
  brand: 'bg-brand text-white hover:bg-brand/90 shadow-xs',
  outline: 'border bg-card hover:bg-accent text-foreground shadow-xs',
  ghost: 'hover:bg-accent text-foreground',
  soft: 'bg-muted hover:bg-accent text-foreground',
  danger: 'bg-wrong text-white hover:bg-wrong/90',
} as const;
const SIZE = { sm: 'h-8 rounded-md px-3 text-xs gap-1.5', md: 'h-9 rounded-lg px-3.5 text-sm gap-2', lg: 'h-11 rounded-xl px-5 text-[15px] gap-2', icon: 'size-9 rounded-lg', 'icon-sm': 'size-8 rounded-md' } as const;
export type ButtonProps = React.ComponentProps<typeof ButtonP> & { variant?: keyof typeof VARIANT; size?: keyof typeof SIZE };
export function Button({ className, variant = 'outline', size = 'md', type = 'button', ...props }: ButtonProps) {
  return <ButtonP type={type} className={cn('inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-4', VARIANT[variant], SIZE[size], className)} {...props} />;
}

// ---------- Card ----------
export function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('relative rounded-2xl border bg-card text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)]', className)} {...props} />;
}
export function CardHeader({ title, sub, action, className }: { title: React.ReactNode; sub?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start gap-x-4 gap-y-2 px-5 pt-5', className)}>
      <div className="min-w-0 flex-1"><h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>{sub ? <p className="mt-1 text-sm text-muted-foreground">{sub}</p> : null}</div>
      {action}
    </div>
  );
}
export function Badge({ className, tone = 'muted', ...props }: React.ComponentProps<'span'> & { tone?: 'muted' | 'right' | 'wrong' | 'warn' | 'brand' | 'solid' }) {
  const t = { muted: 'bg-muted text-muted-foreground', right: 'bg-good/12 text-good', wrong: 'bg-wrong/12 text-wrong', warn: 'bg-warn/15 text-[color-mix(in_oklch,var(--warn)_70%,var(--foreground))]', brand: 'bg-brand/12 text-brand', solid: 'bg-foreground text-background' }[tone];
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', t, className)} {...props} />;
}

// ---------- Tabs (animate-ui: the highlight glides between triggers) ----------
export function Tabs(props: React.ComponentProps<typeof TabsP.Tabs>) { return <TabsP.Tabs {...props} />; }
export function TabsList({ className, children, ...props }: React.ComponentProps<typeof TabsP.TabsList>) {
  return (
    <TabsP.TabsHighlight className="absolute z-0 inset-0 rounded-md bg-background shadow-sm dark:bg-input/40">
      <TabsP.TabsList className={cn('inline-flex h-9 w-fit items-center rounded-lg bg-muted p-[3px] text-muted-foreground', className)} {...props}>{children}</TabsP.TabsList>
    </TabsP.TabsHighlight>
  );
}
export function TabsTrigger({ className, value, ...props }: React.ComponentProps<typeof TabsP.TabsTrigger>) {
  return (
    <TabsP.TabsHighlightItem value={value} className="flex-1">
      <TabsP.TabsTrigger value={value} className={cn('relative z-10 inline-flex h-full w-full items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=active]:text-foreground', className)} {...props} />
    </TabsP.TabsHighlightItem>
  );
}
export const TabsContent = TabsP.TabsContent;
export const TabsContents = TabsP.TabsContents;

// ---------- Switch ----------
export function Switch({ className, ...props }: React.ComponentProps<typeof SwitchP.Switch>) {
  return (
    <SwitchP.Switch className={cn('peer relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full border border-transparent outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input', className)} {...props}>
      <SwitchP.SwitchThumb className="pointer-events-none block size-4 rounded-full bg-background shadow-sm ring-0 data-[state=checked]:translate-x-[15px] data-[state=unchecked]:translate-x-[1px] dark:data-[state=unchecked]:bg-foreground dark:data-[state=checked]:bg-primary-foreground" />
    </SwitchP.Switch>
  );
}

// ---------- Select ----------
export function Select({ value, onValueChange, options, placeholder, label, className, size = 'md' }: { value: string; onValueChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string; label: string; className?: string; size?: 'sm' | 'md' }) {
  const EMPTY = '__all__';
  return (
    <SelectP.Select value={value === '' ? EMPTY : value} onValueChange={(v: string) => onValueChange(v === EMPTY ? '' : v)}>
      <SelectP.SelectTrigger aria-label={label} className={cn('flex w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-input bg-card pr-2 pl-3 text-sm whitespace-nowrap shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[placeholder]:text-muted-foreground dark:bg-input/30', size === 'sm' ? 'h-8' : 'h-9', className)}>
        <span className="truncate"><SelectP.SelectValue placeholder={placeholder} /></span>
        <SelectP.SelectIcon asChild><ChevronsUpDown className="size-4 opacity-50" /></SelectP.SelectIcon>
      </SelectP.SelectTrigger>
      <SelectP.SelectPortal>
        <SelectP.SelectContent position="popper" sideOffset={6} className="relative z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin) overflow-hidden rounded-xl border bg-popover/85 p-1 text-sm shadow-lg backdrop-blur-xl">
          <SelectP.SelectViewport className="max-h-80">
            {options.map((o) => (
              <SelectP.SelectItem key={o.value || EMPTY} value={o.value === '' ? EMPTY : o.value} className="relative flex w-full cursor-default items-center rounded-md py-1.5 pr-8 pl-2 outline-hidden select-none data-[highlighted]:bg-accent">
                <SelectP.SelectItemText>{o.label}</SelectP.SelectItemText>
                <span className="absolute right-2 flex size-4 items-center justify-center"><SelectP.SelectItemIndicator><Check className="size-4" /></SelectP.SelectItemIndicator></span>
              </SelectP.SelectItem>
            ))}
          </SelectP.SelectViewport>
        </SelectP.SelectContent>
      </SelectP.SelectPortal>
    </SelectP.Select>
  );
}

// ---------- Dialog (animate-ui: grows from 0.8 with a tilt and a light blur, spring.dialog) ----------
export function Dialog({ open, onOpenChange, title, description, children, className, hideTitle }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode; className?: string; hideTitle?: boolean }) {
  return (
    <DialogP.Dialog open={open} onOpenChange={onOpenChange}>
      <DialogP.DialogPortal>
        <DialogP.DialogOverlay className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px]" />
        <DialogP.DialogContent className={cn('fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-2xl border bg-popover p-5 shadow-2xl outline-none', className)}>
          <DialogP.DialogTitle className={cn('pr-8 text-base font-semibold tracking-tight', hideTitle && 'sr-only')}>{title}</DialogP.DialogTitle>
          {description ? <DialogP.DialogDescription className="-mt-2 text-sm text-muted-foreground">{description}</DialogP.DialogDescription> : <DialogP.DialogDescription className="sr-only">{title}</DialogP.DialogDescription>}
          {children}
          <DialogP.DialogClose asChild><button type="button" aria-label="Close" className="absolute top-3.5 right-3.5 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"><X className="size-4" /></button></DialogP.DialogClose>
        </DialogP.DialogContent>
      </DialogP.DialogPortal>
    </DialogP.Dialog>
  );
}

// ---------- Accordion ----------
export function Accordion(props: React.ComponentProps<typeof AccordionP.Accordion>) { return <AccordionP.Accordion {...props} />; }
export function AccordionItem({ className, ...props }: React.ComponentProps<typeof AccordionP.AccordionItem>) { return <AccordionP.AccordionItem className={cn('border-b last:border-b-0', className)} {...props} />; }
export function AccordionTrigger({ className, children, ...props }: React.ComponentProps<typeof AccordionP.AccordionTrigger>) {
  return (
    <AccordionP.AccordionHeader className="flex">
      <AccordionP.AccordionTrigger className={cn('group flex flex-1 items-center justify-between gap-4 rounded-lg py-3.5 text-left text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', className)} {...props}>
        {children}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-350 ease-[cubic-bezier(0.215,0.61,0.355,1)] group-data-[state=open]:rotate-180" />
      </AccordionP.AccordionTrigger>
    </AccordionP.AccordionHeader>
  );
}
export function AccordionContent({ className, children, ...props }: React.ComponentProps<typeof AccordionP.AccordionContent>) {
  return <AccordionP.AccordionContent {...props}><div className={cn('pb-4 text-sm', className)}>{children}</div></AccordionP.AccordionContent>;
}

// ---------- Tooltip ----------
export function TooltipProvider({ children }: { children: React.ReactNode }) { return <TooltipP.TooltipProvider delayDuration={150}>{children}</TooltipP.TooltipProvider>; }
export function Tip({ content, children }: { content: React.ReactNode; children: React.ReactElement }) {
  return (
    <TooltipP.Tooltip>
      <TooltipP.TooltipTrigger asChild>{children}</TooltipP.TooltipTrigger>
      <TooltipP.TooltipPortal>
        <TooltipP.TooltipContent sideOffset={6} className="z-50 max-w-xs rounded-md bg-foreground px-3 py-1.5 text-xs text-background">{content}<TooltipP.TooltipArrow className="fill-foreground" /></TooltipP.TooltipContent>
      </TooltipP.TooltipPortal>
    </TooltipP.Tooltip>
  );
}

// ---------- Progress ----------
export function Progress({ value, className }: { value: number | null; className?: string }) {
  return (
    <ProgressP.Progress value={value ?? undefined} className={cn('relative h-1 w-full overflow-hidden rounded-full bg-muted', className)}>
      <ProgressP.ProgressIndicator className={cn('h-full w-full flex-1 rounded-full bg-brand', value == null && 'animate-pulse')} style={{ transform: `translateX(-${100 - (value ?? 40)}%)` }} />
    </ProgressP.Progress>
  );
}

// ---------- Passcode (animate-ui input-otp) ----------
export function Passcode({ value, onChange, onComplete, length = 4, invalid, id }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; length?: number; invalid?: boolean; id?: string }) {
  return (
    <OTPInput id={id} maxLength={length} value={value} onChange={onChange} onComplete={onComplete} pattern={REGEXP_ONLY_DIGITS} inputMode="numeric" autoFocus aria-label="Passcode" containerClassName="flex items-center justify-center gap-2" render={undefined as any}>
      {Array.from({ length }, (_, i) => <Slot key={i} index={i} invalid={invalid} />)}
    </OTPInput>
  );
}
function Slot({ index, invalid }: { index: number; invalid?: boolean }) {
  const ctx = React.useContext(OTPInputContext) as any;
  const { char, hasFakeCaret, isActive } = ctx?.slots?.[index] ?? {};
  return (
    <div data-active={isActive} className={cn('relative flex size-12 items-center justify-center rounded-xl border border-input bg-card text-xl font-semibold shadow-xs transition-all', isActive && 'z-10 border-ring ring-[3px] ring-ring/40', invalid && 'border-wrong ring-wrong/20')}>
      {char ? '•' : null}
      {hasFakeCaret && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><div className="h-5 w-px animate-pulse bg-foreground" /></div>}
    </div>
  );
}
