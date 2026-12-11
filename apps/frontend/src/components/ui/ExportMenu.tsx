import React, { useState } from 'react';
import { Download, FileSpreadsheet, FileText, Loader2, ChevronRight } from 'lucide-react';
import {
  DropdownMenuItem, DropdownMenuPortal, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface ExportableData {
  id: string;
  [key: string]: any;
}

interface ExportMenuProps<T extends ExportableData> {
  data: T[];
  filename?: string;
  columns?: { key: keyof T; label: string }[];
}

// Download helper
const downloadFile = (content: string, filename: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

// Format value for CSV
const formatCsvValue = (value: any): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    return JSON.stringify(value);
  }
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export function ExportMenu<T extends ExportableData>({
  data,
  filename = 'export',
  columns,
}: ExportMenuProps<T>) {

  // Default columns from first data item
  const exportColumns = columns || (data.length > 0
    ? Object.keys(data[0])
      .filter(key => key !== 'id' && typeof data[0][key] !== 'object')
      .map(key => ({ key: key as keyof T, label: key }))
    : []
  );

  const exportToCSV = () => {
    try {
      // Headers
      const headers = exportColumns.map(col => formatCsvValue(col.label)).join(',');

      // Rows
      const rows = data.map(item =>
        exportColumns.map(col => formatCsvValue(item[col.key])).join(',')
      );

      const csv = [headers, ...rows].join('\n');
      downloadFile(csv, `${filename}.csv`, 'text/csv;charset=utf-8');
      toast.success('CSV exported successfully');
    } catch (error) {
      toast.error('Failed to export CSV');
    }
  };

  const exportToJSON = () => {
    try {
      const json = JSON.stringify(data, null, 2);
      downloadFile(json, `${filename}.json`, 'application/json');
      toast.success('JSON exported successfully');
    } catch (error) {
      toast.error('Failed to export JSON');
    }
  };

  if (data.length === 0) return null;

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger asChild className="cursor-pointer gap-2 rounded-xl border border-border bg-card px-4 py-2 text-base font-medium hover:bg-fill">
        <button type="button" aria-label="Export data">
          <Download aria-hidden="true" />
          Export
          <ChevronRight aria-hidden="true" />
        </button>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent sideOffset={8} collisionPadding={8}
          className="w-48 max-w-[var(--radix-dropdown-menu-content-available-width)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain rounded-xl">
          <DropdownMenuItem onSelect={exportToCSV}>
            <FileSpreadsheet className="!text-ok-ink" aria-hidden="true" />
            <div>
              <p>Export as CSV</p>
              <p className="text-xs text-muted-foreground">Comma-separated values</p>
            </div>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={exportToJSON}>
            <FileText className="!text-primary" aria-hidden="true" />
            <div>
              <p>Export as JSON</p>
              <p className="text-xs text-muted-foreground">JavaScript object notation</p>
            </div>
          </DropdownMenuItem>
          <p className="mt-1 border-t border-border bg-fill px-3 py-2 text-xs text-muted-foreground">
            {data.length} {data.length === 1 ? 'item' : 'items'} will be exported
          </p>
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

// Simple export button for single format
interface QuickExportButtonProps<T extends ExportableData> {
  data: T[];
  filename?: string;
  format?: 'csv' | 'json';
  className?: string;
}

export function QuickExportButton<T extends ExportableData>({
  data,
  filename = 'export',
  format = 'csv',
  className,
}: QuickExportButtonProps<T>) {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    if (data.length === 0) {
      toast.error('No data to export');
      return;
    }

    setIsExporting(true);
    try {
      if (format === 'csv') {
        const keys = Object.keys(data[0]).filter(k => k !== 'id');
        const headers = keys.join(',');
        const rows = data.map(item =>
          keys.map(key => formatCsvValue(item[key])).join(',')
        );
        const csv = [headers, ...rows].join('\n');
        downloadFile(csv, `${filename}.csv`, 'text/csv;charset=utf-8');
      } else {
        const json = JSON.stringify(data, null, 2);
        downloadFile(json, `${filename}.json`, 'application/json');
      }
      toast.success('Export completed');
    } catch (error) {
      toast.error('Export failed');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <button
      onClick={handleExport}
      disabled={isExporting || data.length === 0}
      className={cn(
        "flex items-center gap-2 px-3 py-1.5 text-sm text-muted-foreground hover:text-primary hover:bg-primary/5 rounded-lg transition-colors disabled:opacity-50",
        className
      )}
    >
      {isExporting ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : (
        <Download className="w-4 h-4" />
      )}
      Export
    </button>
  );
}

export default ExportMenu;
