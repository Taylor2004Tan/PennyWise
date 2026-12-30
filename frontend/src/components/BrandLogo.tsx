interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 'h-8 w-8 rounded-[10px]',
  md: 'h-10 w-10 rounded-[13px]',
  lg: 'h-16 w-16 rounded-[20px]',
};

/**
 * PennyWise glowing obsidian-mint ring monogram matching the PWA app icon (/icon.svg).
 */
export function BrandLogo({ size = 'md', className = '' }: BrandLogoProps) {
  return (
    <img
      src="/icon.svg"
      alt="PennyWise"
      className={`${SIZE_MAP[size]} shrink-0 object-contain shadow-mint-sm ${className}`}
      draggable={false}
    />
  );
}
