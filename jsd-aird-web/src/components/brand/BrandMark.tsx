export function BrandMark({ size = 32 }: { size?: number }) {
  return <img className="app-brand-mark" src="/brand-icon.png" width={size} height={size} alt="" draggable={false} />;
}
