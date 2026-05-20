import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, rgb, degrees, StandardFonts } from 'pdf-lib';
import JSZip from 'jszip';

// Configure pdfjs worker source using Vite's URL import
// @ts-ignore
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface EditedPage {
  originalPageNumber: number; // 1-indexed
  rotation: number; // 0, 90, 180, 270
}

export interface WatermarkSettings {
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center' | 'diagonal';
}

export interface CompressSettings {
  mode: 'preset' | 'target';
  presetValue?: 'high' | 'recommended' | 'low';
  targetSizeMb?: number;
}

/**
 * Loads a PDF file and returns the pdf.js document proxy.
 */
export async function loadPdfDoc(file: File): Promise<pdfjsLib.PDFDocumentProxy> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  return loadingTask.promise;
}

/**
 * Renders a specific page from a loaded pdf.js document proxy onto a canvas.
 */
export function renderPageFromDoc(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNum: number,
  canvas: HTMLCanvasElement,
  targetWidth = 300
): Promise<pdfjsLib.RenderTask> {
  return pdfDoc.getPage(pageNum).then((page) => {
    const viewport = page.getViewport({ scale: 1.0 });
    const scale = targetWidth / viewport.width;
    const scaledViewport = page.getViewport({ scale });
    
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not get 2D canvas context');
    
    canvas.width = scaledViewport.width;
    canvas.height = scaledViewport.height;
    
    const renderContext = {
      canvasContext: context,
      viewport: scaledViewport,
      canvas: canvas
    };
    
    return page.render(renderContext);
  });
}

/**
 * Helper to parse page ranges (e.g. "1-3, 5, 8-10") into list of page numbers.
 */
export function parsePageRanges(rangeStr: string, totalPages: number): number[] {
  const pages = new Set<number>();
  const parts = rangeStr.split(',');
  
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    
    if (trimmed.includes('-')) {
      const [startStr, endStr] = trimmed.split('-');
      const start = parseInt(startStr.trim(), 10);
      const end = parseInt(endStr.trim(), 10);
      if (!isNaN(start) && !isNaN(end) && start > 0 && end >= start) {
        for (let i = start; i <= Math.min(end, totalPages); i++) {
          pages.add(i);
        }
      }
    } else {
      const pageNum = parseInt(trimmed, 10);
      if (!isNaN(pageNum) && pageNum > 0 && pageNum <= totalPages) {
        pages.add(pageNum);
      }
    }
  }
  
  return Array.from(pages).sort((a, b) => a - b);
}

/**
 * Merges multiple PDFs. If pageOrders is provided, merges specific pages across files.
 */
export async function mergePdfs(
  files: File[],
  pageOrders?: { fileIndex: number; pageNumber: number }[],
  onProgress?: (progress: number) => void
): Promise<Uint8Array> {
  const mergedPdf = await PDFDocument.create();
  
  if (pageOrders) {
    // Load all documents
    const loadedDocs = await Promise.all(
      files.map(async (file) => {
        const arrayBuffer = await file.arrayBuffer();
        return PDFDocument.load(arrayBuffer);
      })
    );
    
    const totalPages = pageOrders.length;
    for (let i = 0; i < totalPages; i++) {
      const { fileIndex, pageNumber } = pageOrders[i];
      const srcDoc = loadedDocs[fileIndex];
      const [copiedPage] = await mergedPdf.copyPages(srcDoc, [pageNumber - 1]);
      mergedPdf.addPage(copiedPage);
      if (onProgress) onProgress(Math.round(((i + 1) / totalPages) * 100));
    }
  } else {
    // File-by-file merge
    const totalFiles = files.length;
    for (let i = 0; i < totalFiles; i++) {
      const file = files[i];
      const arrayBuffer = await file.arrayBuffer();
      const srcDoc = await PDFDocument.load(arrayBuffer);
      const copiedPages = await mergedPdf.copyPages(srcDoc, srcDoc.getPageIndices());
      copiedPages.forEach((page) => mergedPdf.addPage(page));
      if (onProgress) onProgress(Math.round(((i + 1) / totalFiles) * 100));
    }
  }
  
  return mergedPdf.save();
}

/**
 * Splits a PDF range into a single merged PDF.
 */
export async function splitPdf(
  file: File,
  ranges: string,
  onProgress?: (progress: number) => void
): Promise<Uint8Array> {
  const arrayBuffer = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(arrayBuffer);
  const totalPages = srcDoc.getPageCount();
  
  const pageNumbers = parsePageRanges(ranges, totalPages);
  if (pageNumbers.length === 0) {
    throw new Error('No valid pages selected for split');
  }
  
  const splitDoc = await PDFDocument.create();
  const total = pageNumbers.length;
  
  // Copy pages chunk by chunk to report progress
  for (let i = 0; i < total; i++) {
    const pageNum = pageNumbers[i];
    const [copiedPage] = await splitDoc.copyPages(srcDoc, [pageNum - 1]);
    splitDoc.addPage(copiedPage);
    if (onProgress) onProgress(Math.round(((i + 1) / total) * 100));
  }
  
  return splitDoc.save();
}

/**
 * Splits a PDF and packs each selected page into a ZIP as a separate PDF.
 */
export async function splitPdfToMultiple(
  file: File,
  ranges: string,
  onProgress?: (progress: number) => void
): Promise<Blob> {
  const arrayBuffer = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(arrayBuffer);
  const totalPages = srcDoc.getPageCount();
  
  const pageNumbers = parsePageRanges(ranges, totalPages);
  if (pageNumbers.length === 0) {
    throw new Error('No valid pages selected for split');
  }
  
  const zip = new JSZip();
  const total = pageNumbers.length;
  
  for (let i = 0; i < total; i++) {
    const pageNum = pageNumbers[i];
    const newDoc = await PDFDocument.create();
    const [copiedPage] = await newDoc.copyPages(srcDoc, [pageNum - 1]);
    newDoc.addPage(copiedPage);
    
    const pdfBytes = await newDoc.save();
    const filename = `${file.name.replace(/\.pdf$/i, '')}_page_${pageNum}.pdf`;
    zip.file(filename, pdfBytes);
    
    if (onProgress) onProgress(Math.round(((i + 1) / total) * 100));
  }
  
  return zip.generateAsync({ type: 'blob' });
}

/**
 * Reorders, rotates, and deletes pages based on the editedPages array.
 */
export async function processPageEdits(
  file: File,
  editedPages: EditedPage[],
  onProgress?: (progress: number) => void
): Promise<Uint8Array> {
  const arrayBuffer = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(arrayBuffer);
  const destDoc = await PDFDocument.create();
  
  const total = editedPages.length;
  for (let i = 0; i < total; i++) {
    const edit = editedPages[i];
    const [copiedPage] = await destDoc.copyPages(srcDoc, [edit.originalPageNumber - 1]);
    copiedPage.setRotation(degrees(edit.rotation));
    destDoc.addPage(copiedPage);
    
    if (onProgress) onProgress(Math.round(((i + 1) / total) * 100));
  }
  
  return destDoc.save();
}

/**
 * Converts PDF pages into JPEG/PNG image files and packages them in a ZIP.
 */
export async function convertPdfToImages(
  file: File,
  format: 'jpeg' | 'png',
  quality = 0.9,
  onProgress?: (progress: number) => void
): Promise<Blob> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  
  const zip = new JSZip();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create canvas context');
  
  for (let i = 1; i <= numPages; i++) {
    const page = await pdfDoc.getPage(i);
    // Render at 2.0 scale for crisp image quality
    const viewport = page.getViewport({ scale: 2.0 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    
    await page.render({
      canvasContext: context,
      viewport: viewport,
      canvas: canvas
    }).promise;
    
    const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, quality));
    if (!blob) throw new Error('Blob conversion failed');
    const arrayBuffer = await blob.arrayBuffer();
    
    const filename = `${file.name.replace(/\.pdf$/i, '')}_page_${i}.${format}`;
    zip.file(filename, arrayBuffer);
    
    if (onProgress) onProgress(Math.round((i / numPages) * 100));
  }
  
  return zip.generateAsync({ type: 'blob' });
}

/**
 * Creates a single PDF from a list of images (JPEG/PNG/WEBP/etc.)
 */
export async function convertImagesToPdf(
  files: File[],
  onProgress?: (progress: number) => void
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const total = files.length;
  
  for (let i = 0; i < total; i++) {
    const file = files[i];
    const imageBytes = await file.arrayBuffer();
    let embeddedImg;
    
    if (file.type === 'image/jpeg' || file.name.endsWith('.jpg') || file.name.endsWith('.jpeg')) {
      embeddedImg = await pdfDoc.embedJpg(imageBytes);
    } else if (file.type === 'image/png' || file.name.endsWith('.png')) {
      embeddedImg = await pdfDoc.embedPng(imageBytes);
    } else {
      embeddedImg = await embedOtherImage(pdfDoc, file);
    }
    
    const { width, height } = embeddedImg.scale(1.0);
    const page = pdfDoc.addPage([width, height]);
    page.drawImage(embeddedImg, {
      x: 0,
      y: 0,
      width,
      height
    });
    
    if (onProgress) onProgress(Math.round(((i + 1) / total) * 100));
  }
  
  return pdfDoc.save();
}

/**
 * Converts a non-jpg/png image (like WebP) to JPEG via Canvas before embedding.
 */
async function embedOtherImage(pdfDoc: PDFDocument, file: File): Promise<any> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas 2D context error'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        canvas.toBlob(async (blob) => {
          if (!blob) return reject(new Error('Canvas blob failed'));
          const arrayBuffer = await blob.arrayBuffer();
          const embedded = await pdfDoc.embedJpg(arrayBuffer);
          resolve(embedded);
        }, 'image/jpeg', 0.9);
      };
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Adds a custom text watermark on all/selected pages.
 */
export async function addWatermark(
  file: File,
  settings: WatermarkSettings,
  onProgress?: (progress: number) => void
): Promise<Uint8Array> {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(arrayBuffer);
  const pages = pdfDoc.getPages();
  const total = pages.length;
  
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  
  const hex = settings.color.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16) / 255;
  const g = parseInt(hex.substring(2, 4), 16) / 255;
  const b = parseInt(hex.substring(4, 6), 16) / 255;
  
  for (let i = 0; i < total; i++) {
    const page = pages[i];
    const { width, height } = page.getSize();
    const textWidth = font.widthOfTextAtSize(settings.text, settings.fontSize);
    const textHeight = font.heightAtSize(settings.fontSize);
    
    let x = 0;
    let y = 0;
    let rotationAngle = 0;
    
    switch (settings.position) {
      case 'top-left':
        x = 30;
        y = height - textHeight - 30;
        break;
      case 'top-right':
        x = width - textWidth - 30;
        y = height - textHeight - 30;
        break;
      case 'bottom-left':
        x = 30;
        y = 30;
        break;
      case 'bottom-right':
        x = width - textWidth - 30;
        y = 30;
        break;
      case 'center':
        x = (width - textWidth) / 2;
        y = (height - textHeight) / 2;
        break;
      case 'diagonal':
        x = (width - textWidth) / 2;
        y = (height - textHeight) / 2;
        rotationAngle = Math.atan2(height, width) * (180 / Math.PI);
        break;
    }
    
    if (settings.position === 'diagonal') {
      page.drawText(settings.text, {
        x: width / 2 - textWidth / 2,
        y: height / 2 - textHeight / 2,
        size: settings.fontSize,
        font,
        color: rgb(r, g, b),
        opacity: settings.opacity,
        rotate: degrees(rotationAngle)
      });
    } else {
      page.drawText(settings.text, {
        x,
        y,
        size: settings.fontSize,
        font,
        color: rgb(r, g, b),
        opacity: settings.opacity
      });
    }
    
    if (onProgress) onProgress(Math.round(((i + 1) / total) * 100));
  }
  
  return pdfDoc.save();
}

/**
 * Compresses a PDF using presets or calibrated target size.
 */
export async function compressPdf(
  file: File,
  settings: CompressSettings,
  onProgress?: (progress: number) => void
): Promise<{ pdfBytes: Uint8Array; estimatedSize: number; originalSize: number }> {
  const originalSize = file.size;
  const arrayBuffer = await file.arrayBuffer();
  
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  
  let scale = 1.0;
  let quality = 0.7;
  
  if (settings.mode === 'preset') {
    if (settings.presetValue === 'high') {
      scale = 0.5;
      quality = 0.45;
    } else if (settings.presetValue === 'recommended') {
      scale = 1.0;
      quality = 0.75;
    } else {
      scale = 1.5;
      quality = 0.9;
    }
  } else if (settings.mode === 'target' && settings.targetSizeMb) {
    const targetBytes = settings.targetSizeMb * 1024 * 1024;
    
    // If original file is already smaller than target, run basic structure save
    if (originalSize <= targetBytes) {
      const libDoc = await PDFDocument.load(arrayBuffer);
      const pdfBytes = await libDoc.save();
      if (pdfBytes.length <= targetBytes) {
        if (onProgress) onProgress(100);
        return { pdfBytes, estimatedSize: pdfBytes.length, originalSize };
      }
    }
    
    // Sample-page calibration logic
    const sampleIndices: number[] = [1];
    if (numPages > 1) sampleIndices.push(Math.floor(numPages / 2) + 1);
    if (numPages > 2 && !sampleIndices.includes(numPages)) sampleIndices.push(numPages);
    
    let totalSampleBytesConf1 = 0; // scale 1.5, quality 0.90
    let totalSampleBytesConf2 = 0; // scale 1.0, quality 0.75
    let totalSampleBytesConf3 = 0; // scale 0.5, quality 0.45
    
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context error');
    
    for (const pageNum of sampleIndices) {
      const page = await pdfDoc.getPage(pageNum);
      
      // Test Conf 1
      const vp1 = page.getViewport({ scale: 1.5 });
      canvas.width = vp1.width;
      canvas.height = vp1.height;
      await page.render({ canvasContext: ctx, viewport: vp1, canvas: canvas }).promise;
      let d1 = canvas.toDataURL('image/jpeg', 0.90);
      totalSampleBytesConf1 += Math.round((d1.length - 22) * 3 / 4);
      
      // Test Conf 2
      const vp2 = page.getViewport({ scale: 1.0 });
      canvas.width = vp2.width;
      canvas.height = vp2.height;
      await page.render({ canvasContext: ctx, viewport: vp2, canvas: canvas }).promise;
      let d2 = canvas.toDataURL('image/jpeg', 0.75);
      totalSampleBytesConf2 += Math.round((d2.length - 22) * 3 / 4);
      
      // Test Conf 3
      const vp3 = page.getViewport({ scale: 0.5 });
      canvas.width = vp3.width;
      canvas.height = vp3.height;
      await page.render({ canvasContext: ctx, viewport: vp3, canvas: canvas }).promise;
      let d3 = canvas.toDataURL('image/jpeg', 0.45);
      totalSampleBytesConf3 += Math.round((d3.length - 22) * 3 / 4);
    }
    
    const avgBytesConf1 = totalSampleBytesConf1 / sampleIndices.length;
    const avgBytesConf2 = totalSampleBytesConf2 / sampleIndices.length;
    const avgBytesConf3 = totalSampleBytesConf3 / sampleIndices.length;
    
    const estTotalConf1 = avgBytesConf1 * numPages * 1.05;
    const estTotalConf2 = avgBytesConf2 * numPages * 1.05;
    const estTotalConf3 = avgBytesConf3 * numPages * 1.05;
    
    if (targetBytes >= estTotalConf1) {
      scale = 1.5;
      quality = 0.90;
    } else if (targetBytes <= estTotalConf3) {
      scale = 0.5;
      quality = 0.45;
    } else if (targetBytes >= estTotalConf2) {
      // Interpolate between Conf2 and Conf1
      const p = (targetBytes - estTotalConf2) / (estTotalConf1 - estTotalConf2);
      scale = 1.0 + 0.5 * p;
      quality = 0.75 + 0.15 * p;
    } else {
      // Interpolate between Conf3 and Conf2
      const p = (targetBytes - estTotalConf3) / (estTotalConf2 - estTotalConf3);
      scale = 0.5 + 0.5 * p;
      quality = 0.45 + 0.30 * p;
    }
  }
  
  // Render and compile the actual compressed PDF
  const compressedPdf = await PDFDocument.create();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context error');
  
  for (let i = 1; i <= numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    
    await page.render({ canvasContext: ctx, viewport, canvas: canvas }).promise;
    
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) throw new Error('Blob conversion failed');
    const imgBytes = await blob.arrayBuffer();
    const embeddedImg = await compressedPdf.embedJpg(imgBytes);
    
    const newPage = compressedPdf.addPage([viewport.width, viewport.height]);
    newPage.drawImage(embeddedImg, {
      x: 0,
      y: 0,
      width: viewport.width,
      height: viewport.height
    });
    
    if (onProgress) onProgress(Math.round((i / numPages) * 100));
  }
  
  const pdfBytes = await compressedPdf.save();
  return { pdfBytes, estimatedSize: pdfBytes.length, originalSize };
}
