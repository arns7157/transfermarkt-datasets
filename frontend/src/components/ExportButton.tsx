import { Download } from "lucide-react";
import { downloadXlsx, type Column } from "../xlsx";
import { LOCALE } from "../i18n";

// Knop "Excel": downloadt de rijen zoals ze nu getoond worden (filters en sortering inbegrepen).
export default function ExportButton<T>({
  filename,
  rows,
  columns,
  label = "Excel",
  title,
}: {
  filename: string;
  rows: T[];
  columns: Column<T>[];
  label?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="filter-pill export-button"
      disabled={rows.length === 0}
      onClick={() => downloadXlsx(filename, rows, columns, filename)}
      title={title ?? `Download ${rows.length.toLocaleString(LOCALE)} rijen als Excel-bestand (.xlsx)`}
    >
      <Download size={14} />
      {label}
    </button>
  );
}
