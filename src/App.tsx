import { useState, useEffect } from 'react';
import { 
  FolderSync, Scissors, FileDown, Trash2, RotateCw, 
  ArrowRightLeft, Image as ImageIcon, FileImage, PenTool, ArrowLeft, 
  ChevronRight, Sparkles, Download, RefreshCw, Plus, 
  Trash, RotateCcw, Check, Eye, FileText
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';

import { 
  loadPdfDoc, 
  mergePdfs, 
  splitPdf, 
  splitPdfToMultiple, 
  processPageEdits, 
  convertPdfToImages, 
  convertImagesToPdf, 
  addWatermark, 
  compressPdf, 
  parsePageRanges
} from './utils/pdfProcessor';
import type { EditedPage, WatermarkSettings, CompressSettings } from './utils/pdfProcessor';
import { PageThumbnail } from './components/PageThumbnail';
import { FileDropzone } from './components/FileDropzone';
import { ToastList } from './components/Toast';
import type { ToastMessage } from './components/Toast';

const TOOLS = [
  {
    id: 'merge',
    title: 'Merge PDFs',
    desc: 'Combine multiple PDF files or arrange individual pages into a single document.',
    icon: <FolderSync size={24} />,
    color: 'violet'
  },
  {
    id: 'split',
    title: 'Split PDF',
    desc: 'Extract specific page ranges or download each page as a separate PDF.',
    icon: <Scissors size={24} />,
    color: 'pink'
  },
  {
    id: 'compress',
    title: 'Compress PDF',
    desc: 'Reduce file size using presets or specify a target file size (e.g. under 1MB).',
    icon: <FileDown size={24} />,
    color: 'cyan'
  },
  {
    id: 'delete',
    title: 'Delete Pages',
    desc: 'Remove unwanted pages visually from your PDF and export the remaining pages.',
    icon: <Trash2 size={24} />,
    color: 'red'
  },
  {
    id: 'rotate',
    title: 'Rotate Pages',
    desc: 'Rotate individual pages or all pages of a PDF by 90, 180, or 270 degrees.',
    icon: <RotateCw size={24} />,
    color: 'orange'
  },
  {
    id: 'reorder',
    title: 'Reorder Pages',
    desc: 'Drag and drop PDF page thumbnails to arrange pages in your preferred order.',
    icon: <ArrowRightLeft size={24} />,
    color: 'blue'
  },
  {
    id: 'pdf-to-img',
    title: 'PDF to Images',
    desc: 'Convert PDF pages into high-quality JPEG or PNG images packed in a ZIP file.',
    icon: <ImageIcon size={24} />,
    color: 'emerald'
  },
  {
    id: 'img-to-pdf',
    title: 'Images to PDF',
    desc: 'Convert PNG, JPG, or WEBP images into a clean PDF, with customizable ordering.',
    icon: <FileImage size={24} />,
    color: 'purple'
  },
  {
    id: 'watermark',
    title: 'Add Watermark',
    desc: 'Apply custom text watermarks with control over size, color, opacity, and positioning.',
    icon: <PenTool size={24} />,
    color: 'indigo'
  }
];

interface WorkspacePage {
  id: string;
  fileIndex: number;
  pageNumber: number; // 1-indexed (position in loaded doc)
  originalPageNumber: number; // 1-indexed (original page index in file)
  rotation: number; // 0, 90, 180, 270
  markedDelete?: boolean;
}

interface ImageItem {
  id: string;
  file: File;
  url: string;
}

export default function App() {
  const [activeTool, setActiveTool] = useState<string | null>(null);
  
  // Files staged
  const [files, setFiles] = useState<File[]>([]);
  const [loadedPdfDocs, setLoadedPdfDocs] = useState<pdfjsLib.PDFDocumentProxy[]>([]);
  const [pages, setPages] = useState<WorkspacePage[]>([]);
  
  // Image uploader state (for images to pdf)
  const [imageItems, setImageItems] = useState<ImageItem[]>([]);
  
  // Drag states
  const [draggedPageIndex, setDraggedPageIndex] = useState<number | null>(null);
  const [draggedFileIndex, setDraggedFileIndex] = useState<number | null>(null);
  const [draggedImageIndex, setDraggedImageIndex] = useState<number | null>(null);
  
  // Advanced reordering mode inside Merge tool
  const [pageLevelMerge, setPageLevelMerge] = useState(false);
  
  // Tool-specific settings
  const [splitRanges, setSplitRanges] = useState('');
  const [splitMode, setSplitMode] = useState<'single' | 'multiple'>('single');
  const [compressSettings, setCompressSettings] = useState<CompressSettings>({
    mode: 'preset',
    presetValue: 'recommended',
    targetSizeMb: 1.0
  });
  const [watermarkSettings, setWatermarkSettings] = useState<WatermarkSettings>({
    text: 'CONFIDENTIAL',
    fontSize: 48,
    color: '#ef4444',
    opacity: 0.4,
    position: 'diagonal'
  });
  const [pdfToImgFormat, setPdfToImgFormat] = useState<'jpeg' | 'png'>('jpeg');
  const [pdfToImgQuality, setPdfToImgQuality] = useState(0.85);

  // App processing & feedback states
  const [processing, setProcessing] = useState(false);
  const [processingProgress, setProcessingProgress] = useState(0);
  const [processingText, setProcessingText] = useState('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  
  // Output result
  const [successData, setSuccessData] = useState<{
    downloadUrl: string;
    downloadName: string;
    sizeStats?: { before: string; after: string; percentage: string };
  } | null>(null);

  // Show dynamic toast alerts
  const showToast = (message: string, type: 'success' | 'danger' | 'info' = 'info') => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, message, type }]);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Helper formatting function
  const formatBytes = (bytes: number, decimals = 2) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  // Trigger loading documents details
  const loadPdfDocsForFiles = async (newFiles: File[]) => {
    try {
      setProcessing(true);
      setProcessingProgress(0);
      setProcessingText('Loading PDF page details...');
      
      const docs = await Promise.all(newFiles.map(file => loadPdfDoc(file)));
      setLoadedPdfDocs(docs);
      
      const allPages: WorkspacePage[] = [];
      docs.forEach((doc, fileIdx) => {
        for (let p = 1; p <= doc.numPages; p++) {
          allPages.push({
            id: `${fileIdx}-${p}-${Math.random().toString(36).substring(2, 9)}`,
            fileIndex: fileIdx,
            pageNumber: p,
            originalPageNumber: p,
            rotation: 0
          });
        }
      });
      setPages(allPages);
    } catch (err) {
      console.error(err);
      showToast('Error parsing PDF. Verify it is not encrypted or corrupted.', 'danger');
      setFiles([]);
      setLoadedPdfDocs([]);
      setPages([]);
    } finally {
      setProcessing(false);
    }
  };

  const handleFilesSelected = (selectedFiles: File[]) => {
    if (activeTool === 'merge') {
      const mergedList = [...files, ...selectedFiles];
      setFiles(mergedList);
      loadPdfDocsForFiles(mergedList);
    } else {
      setFiles(selectedFiles.slice(0, 1));
      loadPdfDocsForFiles(selectedFiles.slice(0, 1));
    }
  };

  const handleImagesSelected = (selectedFiles: File[]) => {
    const newItems = selectedFiles.map((file) => ({
      id: Math.random().toString(36).substring(2, 9),
      file,
      url: URL.createObjectURL(file)
    }));
    setImageItems((prev) => [...prev, ...newItems]);
  };

  const handleRemoveImage = (id: string, url: string) => {
    URL.revokeObjectURL(url);
    setImageItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleRemoveFile = (idx: number) => {
    const updatedFiles = files.filter((_, i) => i !== idx);
    setFiles(updatedFiles);
    if (updatedFiles.length > 0) {
      loadPdfDocsForFiles(updatedFiles);
    } else {
      setLoadedPdfDocs([]);
      setPages([]);
    }
  };

  // Split Range Bi-directional highlighting
  const toggleSplitPageSelect = (pageNum: number) => {
    const currentSelected = parsePageRanges(splitRanges, pages.length);
    let newSelected: number[];
    if (currentSelected.includes(pageNum)) {
      newSelected = currentSelected.filter((p) => p !== pageNum);
    } else {
      newSelected = [...currentSelected, pageNum].sort((a, b) => a - b);
    }

    // Convert list back to ranges
    if (newSelected.length === 0) {
      setSplitRanges('');
      return;
    }

    const ranges: string[] = [];
    let start = newSelected[0];
    let prev = newSelected[0];

    for (let i = 1; i <= newSelected.length; i++) {
      const curr = newSelected[i];
      if (curr === prev + 1) {
        prev = curr;
      } else {
        if (start === prev) {
          ranges.push(`${start}`);
        } else {
          ranges.push(`${start}-${prev}`);
        }
        start = curr;
        prev = curr;
      }
    }
    setSplitRanges(ranges.join(', '));
  };

  const isPageSelectedInSplit = (pageNum: number) => {
    return parsePageRanges(splitRanges, pages.length).includes(pageNum);
  };

  // Rotate operations
  const rotateIndividualPage = (index: number) => {
    setPages((prev) =>
      prev.map((page, i) => {
        if (i === index) {
          const nextRotation = (page.rotation + 90) % 360;
          return { ...page, rotation: nextRotation };
        }
        return page;
      })
    );
  };

  const rotateAllPages = () => {
    setPages((prev) =>
      prev.map((page) => ({
        ...page,
        rotation: (page.rotation + 90) % 360
      }))
    );
  };

  // Delete operations
  const togglePageDeletion = (index: number) => {
    setPages((prev) =>
      prev.map((page, i) => {
        if (i === index) {
          return { ...page, markedDelete: !page.markedDelete };
        }
        return page;
      })
    );
  };

  // Drag and Drop ordering handlers (Pages)
  const handlePageDragStart = (idx: number) => {
    setDraggedPageIndex(idx);
  };

  const handlePageDrop = (idx: number) => {
    if (draggedPageIndex === null) return;
    const reordered = [...pages];
    const [draggedPage] = reordered.splice(draggedPageIndex, 1);
    reordered.splice(idx, 0, draggedPage);
    setPages(reordered);
    setDraggedPageIndex(null);
  };

  // Drag and Drop ordering handlers (Files)
  const handleFileDragStart = (idx: number) => {
    setDraggedFileIndex(idx);
  };

  const handleFileDrop = (idx: number) => {
    if (draggedFileIndex === null) return;
    const reordered = [...files];
    const [draggedFile] = reordered.splice(draggedFileIndex, 1);
    reordered.splice(idx, 0, draggedFile);
    setFiles(reordered);
    loadPdfDocsForFiles(reordered);
    setDraggedFileIndex(null);
  };

  // Drag and Drop ordering handlers (Images)
  const handleImageDragStart = (idx: number) => {
    setDraggedImageIndex(idx);
  };

  const handleImageDrop = (idx: number) => {
    if (draggedImageIndex === null) return;
    const reordered = [...imageItems];
    const [draggedImg] = reordered.splice(draggedImageIndex, 1);
    reordered.splice(idx, 0, draggedImg);
    setImageItems(reordered);
    setDraggedImageIndex(null);
  };

  // Reset workspace
  const handleStartOver = () => {
    if (successData?.downloadUrl) {
      URL.revokeObjectURL(successData.downloadUrl);
    }
    setFiles([]);
    setLoadedPdfDocs([]);
    setPages([]);
    setSuccessData(null);
    setSplitRanges('');
    setPageLevelMerge(false);
    
    // Revoke images URLs
    imageItems.forEach((item) => URL.revokeObjectURL(item.url));
    setImageItems([]);
  };

  const handleResetTool = () => {
    handleStartOver();
    setActiveTool(null);
  };

  // Execute processing logic
  const handleProcessAction = async () => {
    if (files.length === 0 && imageItems.length === 0) return;
    
    setProcessing(true);
    setProcessingProgress(0);
    setSuccessData(null);

    try {
      if (activeTool === 'merge') {
        setProcessingText('Merging your PDF documents...');
        
        let outputBytes: Uint8Array;
        if (pageLevelMerge) {
          const activePages = pages.filter(p => !p.markedDelete);
          if (activePages.length === 0) throw new Error('No pages left to merge');
          
          const pageOrders = activePages.map((p) => ({
            fileIndex: p.fileIndex,
            pageNumber: p.originalPageNumber
          }));
          
          outputBytes = await mergePdfs(files, pageOrders, setProcessingProgress);
        } else {
          outputBytes = await mergePdfs(files, undefined, setProcessingProgress);
        }

        const blob = new Blob([outputBytes as any], { type: 'application/pdf' });
        const downloadUrl = URL.createObjectURL(blob);
        
        setSuccessData({
          downloadUrl,
          downloadName: 'merged_document.pdf'
        });
        showToast('PDF files merged successfully!', 'success');

      } else if (activeTool === 'split') {
        if (!splitRanges) throw new Error('Please select pages or type a page range to split.');
        
        if (splitMode === 'single') {
          setProcessingText('Splitting PDF into single document...');
          const outputBytes = await splitPdf(files[0], splitRanges, setProcessingProgress);
          const blob = new Blob([outputBytes as any], { type: 'application/pdf' });
          const downloadUrl = URL.createObjectURL(blob);
          
          setSuccessData({
            downloadUrl,
            downloadName: `${files[0].name.replace(/\.pdf$/i, '')}_split.pdf`
          });
        } else {
          setProcessingText('Splitting PDF into separate pages (ZIP)...');
          const zipBlob = await splitPdfToMultiple(files[0], splitRanges, setProcessingProgress);
          const downloadUrl = URL.createObjectURL(zipBlob);
          
          setSuccessData({
            downloadUrl,
            downloadName: `${files[0].name.replace(/\.pdf$/i, '')}_pages.zip`
          });
        }
        showToast('PDF split successfully!', 'success');

      } else if (activeTool === 'delete' || activeTool === 'rotate' || activeTool === 'reorder') {
        setProcessingText('Generating updated PDF...');
        
        // Map pages array to EditedPage format
        const activePages = pages.filter((p) => !p.markedDelete);
        if (activePages.length === 0) throw new Error('Cannot export a PDF with zero pages.');
        
        const edits: EditedPage[] = activePages.map((p) => ({
          originalPageNumber: p.originalPageNumber,
          rotation: p.rotation
        }));

        const outputBytes = await processPageEdits(files[0], edits, setProcessingProgress);
        const blob = new Blob([outputBytes as any], { type: 'application/pdf' });
        const downloadUrl = URL.createObjectURL(blob);
        
        let fileSuffix = 'edited';
        if (activeTool === 'delete') fileSuffix = 'cleaned';
        if (activeTool === 'rotate') fileSuffix = 'rotated';
        if (activeTool === 'reorder') fileSuffix = 'reordered';

        setSuccessData({
          downloadUrl,
          downloadName: `${files[0].name.replace(/\.pdf$/i, '')}_${fileSuffix}.pdf`
        });
        showToast('PDF modifications applied!', 'success');

      } else if (activeTool === 'pdf-to-img') {
        setProcessingText(`Converting PDF pages to ${pdfToImgFormat.toUpperCase()} images...`);
        const zipBlob = await convertPdfToImages(
          files[0],
          pdfToImgFormat,
          pdfToImgQuality,
          setProcessingProgress
        );
        const downloadUrl = URL.createObjectURL(zipBlob);
        
        setSuccessData({
          downloadUrl,
          downloadName: `${files[0].name.replace(/\.pdf$/i, '')}_images.zip`
        });
        showToast('PDF pages converted to images successfully!', 'success');

      } else if (activeTool === 'img-to-pdf') {
        if (imageItems.length === 0) throw new Error('Please upload at least one image file.');
        setProcessingText('Creating PDF from images...');
        
        const imagesOnly = imageItems.map((item) => item.file);
        const outputBytes = await convertImagesToPdf(imagesOnly, setProcessingProgress);
        const blob = new Blob([outputBytes as any], { type: 'application/pdf' });
        const downloadUrl = URL.createObjectURL(blob);
        
        setSuccessData({
          downloadUrl,
          downloadName: 'images_combined.pdf'
        });
        showToast('Images converted to PDF successfully!', 'success');

      } else if (activeTool === 'watermark') {
        if (!watermarkSettings.text.trim()) throw new Error('Please enter watermark text.');
        setProcessingText('Adding watermark to PDF...');
        
        const outputBytes = await addWatermark(
          files[0],
          watermarkSettings,
          setProcessingProgress
        );
        const blob = new Blob([outputBytes as any], { type: 'application/pdf' });
        const downloadUrl = URL.createObjectURL(blob);
        
        setSuccessData({
          downloadUrl,
          downloadName: `${files[0].name.replace(/\.pdf$/i, '')}_watermarked.pdf`
        });
        showToast('Watermark applied successfully!', 'success');

      } else if (activeTool === 'compress') {
        setProcessingText('Compressing PDF...');
        
        const result = await compressPdf(
          files[0],
          compressSettings,
          setProcessingProgress
        );
        
        const blob = new Blob([result.pdfBytes as any], { type: 'application/pdf' });
        const downloadUrl = URL.createObjectURL(blob);
        
        const sizeBefore = formatBytes(result.originalSize);
        const sizeAfter = formatBytes(result.pdfBytes.length);
        const savingPercentage = Math.round(
          ((result.originalSize - result.pdfBytes.length) / result.originalSize) * 100
        );

        setSuccessData({
          downloadUrl,
          downloadName: `${files[0].name.replace(/\.pdf$/i, '')}_compressed.pdf`,
          sizeStats: {
            before: sizeBefore,
            after: sizeAfter,
            percentage: savingPercentage > 0 ? `${savingPercentage}%` : '0%'
          }
        });
        showToast('PDF compressed successfully!', 'success');
      }
    } catch (err: any) {
      console.error(err);
      showToast(err.message || 'An error occurred during processing.', 'danger');
    } finally {
      setProcessing(false);
    }
  };

  // Clean up object URLs on component unmount
  useEffect(() => {
    return () => {
      if (successData?.downloadUrl) {
        URL.revokeObjectURL(successData.downloadUrl);
      }
      imageItems.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, []);

  const getToolTitle = () => {
    return TOOLS.find((t) => t.id === activeTool)?.title || 'PDF Tool';
  };

  const getToolSubtitle = () => {
    switch (activeTool) {
      case 'merge':
        return 'Stitch multiple PDF files or reorder individual pages together.';
      case 'split':
        return 'Extract specific page numbers or split all pages into separate files.';
      case 'compress':
        return 'Reduce PDF file size locally, preset-based or customized targeting.';
      case 'delete':
        return 'Visually select and remove pages you do not need anymore.';
      case 'rotate':
        return 'Rotate PDF pages visually and fix alignment issues.';
      case 'reorder':
        return 'Arrange pages visually in a custom flow using drag & drop.';
      case 'pdf-to-img':
        return 'Convert your PDF sheets into standalone image assets.';
      case 'img-to-pdf':
        return 'Compile photographic scans or digital images into a single PDF.';
      case 'watermark':
        return 'Embed clean text watermarks onto your documents.';
      default:
        return '';
    }
  };

  return (
    <div className="app-container">
      <header className="header">
        <div className="logo-container" onClick={handleResetTool}>
          <div className="logo-icon">
            <Sparkles size={20} />
          </div>
          <span className="logo-text">PDF Toolkit Pro</span>
        </div>
        <div className="subtitle">Secure Client-Side PDF Editor</div>
      </header>

      {/* View router */}
      {!activeTool ? (
        // DASHBOARD VIEW
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2rem' }}>
          <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
            <h1 style={{ marginBottom: '0.5rem', fontWeight: 700 }}>Modify PDFs Like a Pro</h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: '1.1rem' }}>
              High-performance, secure tools running 100% locally in your browser.
            </p>
          </div>
          
          <div className="dashboard-grid">
            {TOOLS.map((tool) => (
              <div 
                key={tool.id} 
                className="tool-card"
                onClick={() => setActiveTool(tool.id)}
              >
                <div className="tool-icon-wrapper" style={{ color: `var(--${tool.color})` }}>
                  {tool.icon}
                </div>
                <div className="tool-title">{tool.title}</div>
                <div className="tool-description">{tool.desc}</div>
                <div className="tool-action-indicator">
                  Get Started <ChevronRight size={14} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        // TOOL WORKSPACE VIEW
        <div className="workspace-container">
          <div className="workspace-header">
            <button className="btn-back" onClick={handleResetTool}>
              <ArrowLeft size={16} /> Back to Tools
            </button>
            <div className="workspace-title-area">
              <h2 className="workspace-title">{getToolTitle()}</h2>
              <span className="workspace-subtitle">{getToolSubtitle()}</span>
            </div>
          </div>

          {!successData ? (
            // WORKSPACE INPUT/EDITOR STAGE
            <div className="workspace-split">
              {/* Main Panel - Upload Area or Editor Canvas */}
              <div className="main-panel">
                {/* Loader Overlay */}
                {processing && (
                  <div className="progress-overlay">
                    <div className="spinner-ring" />
                    <div className="progress-text-container">
                      <div className="progress-title">{processingText}</div>
                      <div className="progress-subtitle">This takes place locally in your browser</div>
                      {processingProgress > 0 && (
                        <>
                          <div className="progress-bar-bg">
                            <div 
                              className="progress-bar-fill" 
                              style={{ width: `${processingProgress}%` }}
                            />
                          </div>
                          <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{processingProgress}%</span>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Staging Render Routing */}
                {files.length === 0 && activeTool !== 'img-to-pdf' && (
                  <FileDropzone
                    accept=".pdf"
                    multiple={activeTool === 'merge'}
                    onFilesSelected={handleFilesSelected}
                    onRejected={(rejected) => showToast(`${rejected.length} file(s) skipped. Please upload PDFs only.`, 'danger')}
                    title={activeTool === 'merge' ? 'Upload multiple PDF files' : 'Upload your PDF document'}
                    description="Drag & drop or click to choose from your device"
                  />
                )}

                {imageItems.length === 0 && activeTool === 'img-to-pdf' && (
                  <FileDropzone
                    accept=".png,.jpg,.jpeg,.webp"
                    multiple={true}
                    onFilesSelected={handleImagesSelected}
                    onRejected={(rejected) => showToast(`${rejected.length} file(s) skipped. Unsupported image format.`, 'danger')}
                    title="Upload images to convert"
                    description="Supports PNG, JPG, JPEG, and WEBP formats"
                  />
                )}

                {/* Staging editor for Merge Files list */}
                {activeTool === 'merge' && files.length > 0 && !pageLevelMerge && (
                  <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem', flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>Staged Files ({files.length})</span>
                      <button 
                        className="btn-back"
                        style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}
                        onClick={() => setPageLevelMerge(true)}
                      >
                        <Eye size={14} /> Reorder Page-by-Page
                      </button>
                    </div>
                    
                    <div className="staging-list">
                      {files.map((file, idx) => (
                        <div
                          key={idx}
                          className="staging-item"
                          draggable
                          onDragStart={() => handleFileDragStart(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleFileDrop(idx)}
                        >
                          <div className="staging-info">
                            <FileText size={18} className="staging-icon" />
                            <span className="staging-name">{file.name}</span>
                            <span className="staging-meta">({formatBytes(file.size)})</span>
                          </div>
                          <div className="staging-actions">
                            <button className="btn-icon-danger" onClick={() => handleRemoveFile(idx)}>
                              <Trash size={16} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    
                    <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'center' }}>
                      <label className="btn-secondary" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', maxWidth: '200px', justifyContent: 'center' }}>
                        <Plus size={16} /> Stash More Files
                        <input
                          type="file"
                          accept=".pdf"
                          multiple
                          style={{ display: 'none' }}
                          onChange={(e) => e.target.files && handleFilesSelected(Array.from(e.target.files))}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* Staging page canvas previews for PDF tools */}
                {files.length > 0 && (activeTool !== 'merge' || pageLevelMerge) && activeTool !== 'img-to-pdf' && (
                  <div className="pages-grid-container">
                    {activeTool === 'merge' && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                        <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>Page Interleaving Workspace</span>
                        <button 
                          className="btn-back"
                          style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}
                          onClick={() => setPageLevelMerge(false)}
                        >
                          <FileText size={14} /> File View
                        </button>
                      </div>
                    )}
                    
                    <div className="pages-grid">
                      {pages.map((page, idx) => {
                        const isSelected = activeTool === 'split' && isPageSelectedInSplit(idx + 1);
                        const isDeleted = page.markedDelete;
                        const docProxy = loadedPdfDocs[page.fileIndex];
                        
                        if (!docProxy) return null;

                        return (
                          <div
                            key={page.id}
                            className={`page-thumbnail-card ${isSelected ? 'selected' : ''} ${isDeleted ? 'marked-delete' : ''}`}
                            draggable={activeTool === 'reorder' || activeTool === 'merge'}
                            onDragStart={() => handlePageDragStart(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => handlePageDrop(idx)}
                            onClick={() => {
                              if (activeTool === 'split') {
                                toggleSplitPageSelect(idx + 1);
                              }
                            }}
                          >
                            <PageThumbnail
                              pdfDoc={docProxy}
                              pageNumber={page.originalPageNumber}
                              rotation={page.rotation}
                            />
                            <div className="page-number-badge">
                              Page {idx + 1}
                              {activeTool === 'merge' && (
                                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block' }}>
                                  [F{page.fileIndex + 1}-P{page.originalPageNumber}]
                                </span>
                              )}
                            </div>

                            {/* Mini hover actions */}
                            <div className="page-actions-overlay" onClick={(e) => e.stopPropagation()}>
                              {activeTool === 'rotate' && (
                                <button className="mini-action-btn" onClick={() => rotateIndividualPage(idx)}>
                                  <RotateCw size={12} />
                                </button>
                              )}
                              {(activeTool === 'delete' || (activeTool === 'merge' && pageLevelMerge)) && (
                                <button 
                                  className="mini-action-btn btn-delete" 
                                  onClick={() => togglePageDeletion(idx)}
                                >
                                  {isDeleted ? <Check size={12} /> : <Trash size={12} />}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Staging editor for Image converter */}
                {activeTool === 'img-to-pdf' && imageItems.length > 0 && (
                  <div className="pages-grid-container">
                    <div className="pages-grid">
                      {imageItems.map((item, idx) => (
                        <div
                          key={item.id}
                          className="page-thumbnail-card"
                          draggable
                          onDragStart={() => handleImageDragStart(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleImageDrop(idx)}
                        >
                          <div className="aspect-square-wrapper">
                            <img src={item.url} alt={item.file.name} />
                          </div>
                          <div className="page-number-badge" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%', textAlign: 'center' }}>
                            {item.file.name}
                          </div>
                          
                          <div className="page-actions-overlay">
                            <button 
                              className="mini-action-btn btn-delete" 
                              onClick={() => handleRemoveImage(item.id, item.url)}
                            >
                              <Trash size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    
                    <div style={{ display: 'flex', justifyContent: 'center', marginTop: '2rem' }}>
                      <label className="btn-secondary" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', maxWidth: '200px', justifyContent: 'center' }}>
                        <Plus size={16} /> Add Images
                        <input
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp"
                          multiple
                          style={{ display: 'none' }}
                          onChange={(e) => e.target.files && handleImagesSelected(Array.from(e.target.files))}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Sidebar Config Panel */}
              <div className="sidebar-panel">
                <div className="sidebar-section">
                  <div className="sidebar-title">Configuration</div>
                  
                  {/* Tools conditional settings options */}
                  {activeTool === 'merge' && (
                    <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                      {pageLevelMerge ? (
                        <p>Drag and drop pages to interleave them. Hover over pages to delete individual pages from the merge sequence.</p>
                      ) : (
                        <p>Drag and drop file rows to arrange document compile order. Click "Reorder Page-by-Page" to construct customized page layouts.</p>
                      )}
                    </div>
                  )}

                  {activeTool === 'split' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                      <div className="form-group">
                        <label className="form-label">Page Ranges</label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="e.g. 1-3, 5, 8-12"
                          value={splitRanges}
                          onChange={(e) => setSplitRanges(e.target.value)}
                        />
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          Click thumbnails to select pages visually or input standard ranges.
                        </span>
                      </div>

                      <div className="form-group">
                        <label className="form-label">Split Output Mode</label>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            className={`btn-secondary ${splitMode === 'single' ? 'active' : ''}`}
                            style={{ flex: 1, padding: '0.5rem', fontSize: '0.85rem' }}
                            onClick={() => setSplitMode('single')}
                          >
                            Single Merged PDF
                          </button>
                          <button
                            className={`btn-secondary ${splitMode === 'multiple' ? 'active' : ''}`}
                            style={{ flex: 1, padding: '0.5rem', fontSize: '0.85rem' }}
                            onClick={() => setSplitMode('multiple')}
                          >
                            Separate Pages (ZIP)
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeTool === 'compress' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                      <div className="form-group">
                        <label className="form-label">Compression Strategy</label>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            className={`btn-secondary ${compressSettings.mode === 'preset' ? 'active' : ''}`}
                            style={{ flex: 1, padding: '0.5rem', fontSize: '0.85rem' }}
                            onClick={() => setCompressSettings((prev) => ({ ...prev, mode: 'preset' }))}
                          >
                            Preset Modes
                          </button>
                          <button
                            className={`btn-secondary ${compressSettings.mode === 'target' ? 'active' : ''}`}
                            style={{ flex: 1, padding: '0.5rem', fontSize: '0.85rem' }}
                            onClick={() => setCompressSettings((prev) => ({ ...prev, mode: 'target' }))}
                          >
                            Target Size (MB)
                          </button>
                        </div>
                      </div>

                      {compressSettings.mode === 'preset' ? (
                        <div className="preset-grid">
                          <button
                            className={`preset-btn ${compressSettings.presetValue === 'high' ? 'active' : ''}`}
                            onClick={() => setCompressSettings((prev) => ({ ...prev, presetValue: 'high' }))}
                          >
                            <span className="preset-name">High Compression</span>
                            <span className="preset-desc">Max size reduction (scanned quality: 72 DPI, 45% quality)</span>
                          </button>
                          
                          <button
                            className={`preset-btn ${compressSettings.presetValue === 'recommended' ? 'active' : ''}`}
                            onClick={() => setCompressSettings((prev) => ({ ...prev, presetValue: 'recommended' }))}
                          >
                            <span className="preset-name">Recommended</span>
                            <span className="preset-desc">Balanced quality & size (screen quality: 150 DPI, 75% quality)</span>
                          </button>

                          <button
                            className={`preset-btn ${compressSettings.presetValue === 'low' ? 'active' : ''}`}
                            onClick={() => setCompressSettings((prev) => ({ ...prev, presetValue: 'low' }))}
                          >
                            <span className="preset-name">Low Compression</span>
                            <span className="preset-desc">High print resolution (print quality: 200 DPI, 90% quality)</span>
                          </button>
                        </div>
                      ) : (
                        <div className="form-group">
                          <label className="form-label">
                            Target File Size
                            <span style={{ fontWeight: 600 }}>{compressSettings.targetSizeMb} MB</span>
                          </label>
                          <input
                            type="range"
                            min="0.1"
                            max="10.0"
                            step="0.1"
                            value={compressSettings.targetSizeMb}
                            onChange={(e) => setCompressSettings((prev) => ({ ...prev, targetSizeMb: parseFloat(e.target.value) }))}
                          />
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            We calibrate JPEG conversion properties client-side to target this file size.
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {activeTool === 'delete' && (
                    <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                      <p>Hover over pages and click the Trash icon to mark them for deletion. Deleted pages will be skipped in final export.</p>
                    </div>
                  )}

                  {activeTool === 'rotate' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                        Hover over individual pages to rotate them 90° clockwise.
                      </p>
                      <button className="btn-secondary" onClick={rotateAllPages}>
                        <RotateCw size={14} style={{ marginRight: '0.5rem' }} /> Rotate All Pages
                      </button>
                    </div>
                  )}

                  {activeTool === 'reorder' && (
                    <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                      <p>Drag and drop pages in the grid to change their sequence. Left-to-right, top-to-bottom represents compile flow.</p>
                    </div>
                  )}

                  {activeTool === 'pdf-to-img' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                      <div className="form-group">
                        <label className="form-label">Output Format</label>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            className={`btn-secondary ${pdfToImgFormat === 'jpeg' ? 'active' : ''}`}
                            style={{ flex: 1, padding: '0.5rem' }}
                            onClick={() => setPdfToImgFormat('jpeg')}
                          >
                            JPEG
                          </button>
                          <button
                            className={`btn-secondary ${pdfToImgFormat === 'png' ? 'active' : ''}`}
                            style={{ flex: 1, padding: '0.5rem' }}
                            onClick={() => setPdfToImgFormat('png')}
                          >
                            PNG
                          </button>
                        </div>
                      </div>

                      {pdfToImgFormat === 'jpeg' && (
                        <div className="form-group">
                          <label className="form-label">
                            Image Quality 
                            <span style={{ fontWeight: 600 }}>{Math.round(pdfToImgQuality * 100)}%</span>
                          </label>
                          <input
                            type="range"
                            min="0.5"
                            max="1.0"
                            step="0.05"
                            value={pdfToImgQuality}
                            onChange={(e) => setPdfToImgQuality(parseFloat(e.target.value))}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {activeTool === 'img-to-pdf' && (
                    <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                      <p>Rearrange uploaded images by dragging. The images will compile into full-sized pages in the export PDF.</p>
                    </div>
                  )}

                  {activeTool === 'watermark' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                      <div className="form-group">
                        <label className="form-label">Watermark Text</label>
                        <input
                          type="text"
                          className="form-control"
                          value={watermarkSettings.text}
                          onChange={(e) => setWatermarkSettings((prev) => ({ ...prev, text: e.target.value }))}
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">
                          Font Size
                          <span style={{ fontWeight: 600 }}>{watermarkSettings.fontSize} pt</span>
                        </label>
                        <input
                          type="range"
                          min="12"
                          max="96"
                          step="2"
                          value={watermarkSettings.fontSize}
                          onChange={(e) => setWatermarkSettings((prev) => ({ ...prev, fontSize: parseInt(e.target.value, 10) }))}
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">Position</label>
                        <select
                          className="form-control"
                          value={watermarkSettings.position}
                          onChange={(e: any) => setWatermarkSettings((prev) => ({ ...prev, position: e.target.value }))}
                        >
                          <option value="diagonal">Diagonal (Rotated Center)</option>
                          <option value="center">Center</option>
                          <option value="top-left">Top Left</option>
                          <option value="top-right">Top Right</option>
                          <option value="bottom-left">Bottom Left</option>
                          <option value="bottom-right">Bottom Right</option>
                        </select>
                      </div>

                      <div style={{ display: 'flex', gap: '1rem' }}>
                        <div className="form-group" style={{ flex: 1 }}>
                          <label className="form-label">Color</label>
                          <input
                            type="color"
                            className="form-control"
                            style={{ padding: '0.2rem', height: '42px', cursor: 'pointer' }}
                            value={watermarkSettings.color}
                            onChange={(e) => setWatermarkSettings((prev) => ({ ...prev, color: e.target.value }))}
                          />
                        </div>
                        <div className="form-group" style={{ flex: 2 }}>
                          <label className="form-label">
                            Opacity
                            <span style={{ fontWeight: 600 }}>{Math.round(watermarkSettings.opacity * 100)}%</span>
                          </label>
                          <input
                            type="range"
                            min="0.1"
                            max="1.0"
                            step="0.05"
                            value={watermarkSettings.opacity}
                            onChange={(e) => setWatermarkSettings((prev) => ({ ...prev, opacity: parseFloat(e.target.value) }))}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {/* File diagnostics info */}
                  {files.length > 0 && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>Active File:</span>
                      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '200px' }}>
                        {files[0].name}
                      </span>
                    </div>
                  )}
                  {imageItems.length > 0 && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>Staged Images:</span>
                      <span style={{ fontWeight: 500 }}>
                        {imageItems.length} files
                      </span>
                    </div>
                  )}
                  
                  <button
                    className="btn-primary"
                    disabled={processing || (files.length === 0 && imageItems.length === 0)}
                    onClick={handleProcessAction}
                  >
                    <Sparkles size={16} /> Process & Download
                  </button>
                  
                  {(files.length > 0 || imageItems.length > 0) && (
                    <button
                      className="btn-secondary"
                      style={{ padding: '0.6rem 1.2rem', fontSize: '0.85rem' }}
                      onClick={handleStartOver}
                    >
                      <RotateCcw size={12} style={{ marginRight: '0.4rem' }} /> Clear Workspace
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            // SUCCESS DOWNLOAD STAGE
            <div className="main-panel">
              <div className="success-container">
                <div className="success-icon-wrapper">
                  <Check size={40} />
                </div>
                <h2 className="success-title">Your PDF is Ready!</h2>
                <p className="success-desc">
                  We completed the modifications completely in your browser. Click the button below to download the modified document.
                </p>

                {/* Size Optimization statistics */}
                {successData.sizeStats && (
                  <div className="stats-card">
                    <div className="stat-item">
                      <span className="stat-val">{successData.sizeStats.before}</span>
                      <span className="stat-lbl">Original</span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-val reduced">{successData.sizeStats.after}</span>
                      <span className="stat-lbl">Compressed</span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-val reduced" style={{ fontWeight: 800 }}>
                        {successData.sizeStats.percentage}
                      </span>
                      <span className="stat-lbl">Savings</span>
                    </div>
                  </div>
                )}

                <div className="success-actions">
                  <a
                    href={successData.downloadUrl}
                    download={successData.downloadName}
                    className="btn-primary"
                    style={{ textDecoration: 'none', flex: 2 }}
                    onClick={() => showToast('Downloading file...', 'success')}
                  >
                    <Download size={18} /> Download Document
                  </a>
                  <button className="btn-secondary" onClick={handleStartOver}>
                    <RefreshCw size={14} style={{ marginRight: '0.5rem' }} /> Reset
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Persistent notifications toasts rendering */}
      <ToastList toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
