import QRCode from 'qrcode';
import { useMemo } from 'react';
import { cn } from '../../lib/cn';

interface OrderQrCodeProps {
  value: string;
  size?: number;
  className?: string;
}

export function OrderQrCode({ value, size = 180, className }: OrderQrCodeProps) {
  const matrix = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const rects: Array<{ x: number; y: number }> = [];

    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.modules.get(row, col)) {
          rects.push({ x: col, y: row });
        }
      }
    }

    return { count, rects };
  }, [value]);

  const quietZone = 3;
  const totalView = matrix.count + quietZone * 2;

  return (
    <div
      className={cn(
        'inline-flex flex-col items-center gap-2 rounded-[var(--radius-lg)] border-2 border-[var(--border-brass)] bg-[#F3E7D0] p-3 shadow-[var(--shadow-card)]',
        className,
      )}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${totalView} ${totalView}`}
        role="img"
        aria-label={`رمز الاستجابة السريعة للطلب ${value}`}
        shapeRendering="crispEdges"
        className="block rounded-[var(--radius-sm)] bg-[#F3E7D0]"
      >
        <rect x={0} y={0} width={totalView} height={totalView} fill="#F3E7D0" />
        {matrix.rects.map((cell) => (
          <rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x + quietZone}
            y={cell.y + quietZone}
            width={1}
            height={1}
            fill="#1E2B33"
          />
        ))}
      </svg>
    </div>
  );
}
