import type { Task } from '@tq/shared/api';
import { Braces, Globe, type LucideIcon, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from 'cn';

const TYPES = {
  llm: { label: 'LLM', icon: Sparkles, className: 'border-violet-200 bg-violet-50 text-violet-700' },
  js: { label: 'JS', icon: Braces, className: 'border-amber-200 bg-amber-50 text-amber-700' },
  http: { label: 'HTTP', icon: Globe, className: 'border-sky-200 bg-sky-50 text-sky-700' },
} satisfies Record<Task['type'], { label: string; icon: LucideIcon; className: string }>;

export function TaskTypeBadge({ type }: { type: Task['type'] }) {
  const { label, icon: Icon, className } = TYPES[type];
  return (
    <Badge variant="outline" className={cn('font-mono', className)}>
      <Icon data-icon="inline-start" />
      {label}
    </Badge>
  );
}
