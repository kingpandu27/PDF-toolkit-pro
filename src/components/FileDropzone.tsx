import React, { useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';

interface FileDropzoneProps {
  accept: string;
  multiple: boolean;
  onFilesSelected: (files: File[]) => void;
  onRejected?: (files: File[]) => void;
  title?: string;
  description?: string;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  accept,
  multiple,
  onFilesSelected,
  onRejected,
  title = 'Drag & drop files here',
  description = 'or click to browse from your computer'
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const filesArray = Array.from(e.dataTransfer.files);
      const filtered = filterFiles(filesArray);
      if (filtered.length > 0) {
        onFilesSelected(filtered);
      }
      if (onRejected && filesArray.length > filtered.length) {
        onRejected(filesArray.filter(f => !filtered.includes(f)));
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const filesArray = Array.from(e.target.files);
      const filtered = filterFiles(filesArray);
      if (filtered.length > 0) {
        onFilesSelected(filtered);
      }
      if (onRejected && filesArray.length > filtered.length) {
        onRejected(filesArray.filter(f => !filtered.includes(f)));
      }
    }
  };

  const handleClick = () => {
    fileInputRef.current?.click();
  };

  const filterFiles = (files: File[]): File[] => {
    const extensions = accept.split(',').map((ext) => ext.trim().toLowerCase());
    
    return files.filter((file) => {
      const fileName = file.name.toLowerCase();
      
      return extensions.some((ext) => {
        if (ext === 'image/*') {
          return file.type.startsWith('image/');
        }
        if (ext.startsWith('.')) {
          return fileName.endsWith(ext);
        }
        return file.type === ext;
      });
    });
  };

  return (
    <div
      className={`upload-zone ${isDragging ? 'dragging' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={handleClick}
    >
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        accept={accept}
        multiple={multiple}
        className="file-input-hidden"
      />
      <div className="upload-icon-wrapper">
        <UploadCloud size={32} />
      </div>
      <div className="upload-title">{title}</div>
      <div className="upload-text">{description}</div>
    </div>
  );
};
