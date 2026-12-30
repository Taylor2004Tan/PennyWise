import {
  Utensils,
  ShoppingBasket,
  Car,
  Shirt,
  ShoppingBag,
  Film,
  Zap,
  GraduationCap,
  HeartPulse,
  Sparkles,
  Plane,
  Home,
  Repeat,
  Tag,
  Briefcase,
  Laptop,
  Store,
  TrendingUp,
  Gift,
  Coins,
  type LucideIcon,
} from 'lucide-react';

const ICON_BY_NAME: Record<string, LucideIcon> = {
  // Expense categories
  'food & dining': Utensils,
  groceries: ShoppingBasket,
  transportation: Car,
  clothing: Shirt,
  shopping: ShoppingBag,
  entertainment: Film,
  'bills & utilities': Zap,
  education: GraduationCap,
  healthcare: HeartPulse,
  'personal care': Sparkles,
  travel: Plane,
  'housing & rent': Home,
  subscriptions: Repeat,
  miscellaneous: Tag,
  // Income categories
  salary: Briefcase,
  freelance: Laptop,
  business: Store,
  investment: TrendingUp,
  gift: Gift,
  other: Coins,
};

export function getCategoryLucideIcon(name: string | null | undefined): LucideIcon {
  if (!name) return Tag;
  return ICON_BY_NAME[name.trim().toLowerCase()] || Tag;
}

interface CategoryIconBadgeProps {
  name: string | null | undefined;
  color?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function CategoryIconBadge({
  name,
  color = '#5cf2a0',
  size = 'md',
  className = '',
}: CategoryIconBadgeProps) {
  const Icon = getCategoryLucideIcon(name);
  const safeColor = color || '#5cf2a0';
  const boxClass =
    size === 'sm'
      ? 'h-8 w-8 rounded-xl'
      : size === 'lg'
        ? 'h-12 w-12 rounded-2xl'
        : 'h-10 w-10 rounded-xl';
  const iconClass = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-5.5 w-5.5' : 'h-4.5 w-4.5';

  return (
    <div
      className={`flex shrink-0 items-center justify-center border border-white/10 backdrop-blur-md ${boxClass} ${className}`}
      style={{
        backgroundColor: `${safeColor}1f`,
        borderColor: `${safeColor}38`,
        color: safeColor,
      }}
    >
      <Icon className={iconClass} />
    </div>
  );
}
