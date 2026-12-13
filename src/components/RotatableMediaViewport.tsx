import { useEffect, useRef, useState } from 'react';
import type { VideoRotationDegrees } from '../types/project';

interface RotatableMediaViewportProps {
  rotation: VideoRotationDegrees;
  className?: string;
  children: React.ReactNode;
}

/**
 * Renders video or image media rotated by 0 / 90 / 180 / 270 degrees without cropping.
 * At 90° and 270°, the inner media frame swaps its CSS width and height to match the
 * measured container bounds so object-contain scales cleanly inside the rotated frame.
 */
export function RotatableMediaViewport({
  rotation,
  className = '',
  children,
}: RotatableMediaViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const isQuarterTurn = rotation === 90 || rotation === 270;
  const hasMeasuredSize = size.width > 0 && size.height > 0;

  const innerStyle: React.CSSProperties =
    isQuarterTurn && hasMeasuredSize
      ? {
          width: `${size.height}px`,
          height: `${size.width}px`,
          transform: `rotate(${rotation}deg)`,
          transformOrigin: 'center center',
        }
      : {
          width: '100%',
          height: '100%',
          transform: `rotate(${rotation}deg)`,
          transformOrigin: 'center center',
        };

  return (
    <div
      ref={containerRef}
      className={`relative flex items-center justify-center overflow-hidden bg-black ${className}`}
    >
      <div
        style={innerStyle}
        className="flex shrink-0 items-center justify-center transition-transform duration-200 ease-out"
      >
        {children}
      </div>
    </div>
  );
}
