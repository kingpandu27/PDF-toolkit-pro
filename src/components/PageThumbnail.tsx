import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { renderPageFromDoc } from '../utils/pdfProcessor';

interface PageThumbnailProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  rotation: number;
  onLoaded?: () => void;
}

export const PageThumbnail: React.FC<PageThumbnailProps> = ({
  pdfDoc,
  pageNumber,
  rotation,
  onLoaded
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function render() {
      if (!canvasRef.current) return;
      try {
        setLoading(true);
        renderTask = await renderPageFromDoc(pdfDoc, pageNumber, canvasRef.current, 150);
        await renderTask.promise;
        if (active && onLoaded) onLoaded();
      } catch (err: any) {
        if (err?.name === 'RenderingCancelledException') return;
        console.error(`Error rendering page ${pageNumber}:`, err);
      } finally {
        if (active) setLoading(false);
      }
    }
    render();
    
    return () => {
      active = false;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, pageNumber]);

  return (
    <div className="canvas-wrapper">
      {loading && <div className="skeleton-thumb" />}
      <canvas
        ref={canvasRef}
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          display: loading ? 'none' : 'block'
        }}
      />
    </div>
  );
};
