import { memo, useMemo } from 'react';
import QRCode from 'qrcode';

export interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
  title?: string;
}

/**
 * Gera QR Code vetorial SVG 100% localmente (memoizado para evitar re-renders durante a letra).
 */
export const QrCodeSvg = memo(function QrCodeSvg({
  value,
  size = 128,
  className = '',
  title = 'QR Code para pedir música',
}: QrCodeSvgProps) {
  const svgData = useMemo(() => {
    const qr = QRCode.create(value || 'https://spotke.com.br', { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const margin = 2;
    const total = count + margin * 2;
    const paths: string[] = [];

    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          const x = c + margin;
          const y = r + margin;
          paths.push(`M${x},${y}h1v1h-1z`);
        }
      }
    }

    return {
      viewBox: `0 0 ${total} ${total}`,
      pathData: paths.join(''),
    };
  }, [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={svgData.viewBox}
      role="img"
      aria-label={title}
      className={`rounded-lg bg-white p-1 ${className}`}
      shapeRendering="crispEdges"
    >
      <title>{title}</title>
      <rect width="100%" height="100%" fill="#ffffff" />
      <path d={svgData.pathData} fill="#09090b" />
    </svg>
  );
});
