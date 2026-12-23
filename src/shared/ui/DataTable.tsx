import { useEffect, useState, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type Row,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";
import { Button } from "./button";
import { Skeleton } from "./skeleton";
import { ErrorState } from "./states";
import { cn } from "./utils";

/** Per-column options read by DataTable through `columnDef.meta`. */
export type ColumnMeta = {
  /** Extra classes for the header and every cell, e.g. "max-md:hidden". */
  className?: string;
  /** Figures: right aligned with tabular digits. */
  numeric?: boolean;
};
declare module "@tanstack/react-table" {
  interface ColumnMeta<TData, TValue> {
    className?: string;
    numeric?: boolean;
  }
}

/**
 * A list of records as a table: sortable headers, Previous / Next paging over the
 * loaded rows (and `onLoadMore` for the next server page), loading, error, empty and
 * no-result states, and rows that open on click or Enter. A row's own buttons and
 * menus stop the click from reaching the row.
 */
export function DataTable<T>({
  columns,
  data,
  getRowId,
  label,
  loading = false,
  error,
  onRetry,
  empty,
  noResults,
  filtered = false,
  onRowClick,
  rowLabel,
  initialSorting = [],
  pageSize = 25,
  hasMore = false,
  onLoadMore,
  className,
}: {
  columns: ColumnDef<T, unknown>[];
  data: T[] | undefined;
  getRowId: (row: T) => string;
  /** Accessible name of the table, e.g. "Patients". */
  label: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  /** Shown instead of the table when nothing exists yet. */
  empty?: ReactNode;
  /** Shown in the table body when a search or filter matches nothing. */
  noResults?: ReactNode;
  /** True while a search or filter narrows the rows (chooses noResults over empty). */
  filtered?: boolean;
  onRowClick?: (row: T) => void;
  /** What Enter on a row does, said to screen readers, e.g. "Open Ayesha Bibi". */
  rowLabel?: (row: T) => string;
  initialSorting?: SortingState;
  pageSize?: number;
  /** The server has more rows after the loaded ones. */
  hasMore?: boolean;
  onLoadMore?: () => Promise<void>;
  className?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize });
  const [more, setMore] = useState(false);
  const table = useReactTable({
    data: data ?? [],
    columns,
    getRowId: (r) => getRowId(r),
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });
  const total = data?.length ?? 0;
  // A new search or filter starts again on the first page.
  useEffect(() => {
    setPagination((p) =>
      p.pageIndex * p.pageSize >= Math.max(total, 1)
        ? { ...p, pageIndex: 0 }
        : p,
    );
  }, [total]);

  if (error)
    return (
      <ErrorState
        title="This list could not be loaded"
        message={error}
        retry={onRetry}
      />
    );
  if (!loading && data && !data.length && !filtered && empty)
    return <>{empty}</>;

  const { pageIndex } = pagination;
  const first = total ? pageIndex * pageSize + 1 : 0;
  const last = Math.min(total, (pageIndex + 1) * pageSize);
  const canNext = table.getCanNextPage() || (hasMore && !!onLoadMore);
  const metaClass = (meta: ColumnMeta | undefined) =>
    cn(meta?.className, meta?.numeric && "text-right tabular-nums");

  async function next() {
    if (table.getCanNextPage()) return table.nextPage();
    if (!onLoadMore) return;
    setMore(true);
    try {
      await onLoadMore();
      setPagination((p) => ({ ...p, pageIndex: p.pageIndex + 1 }));
    } finally {
      setMore(false);
    }
  }

  const rows = table.getRowModel().rows;
  const open = (row: Row<T>) => onRowClick?.(row.original);

  return (
    <div className={cn("grid gap-0", className)}>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table aria-label={label} aria-busy={loading || undefined}>
          <TableHeader className="bg-muted/50">
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className="hover:bg-transparent">
                {hg.headers.map((h) => {
                  const sorted = h.column.getIsSorted();
                  const meta = h.column.columnDef.meta;
                  return (
                    <TableHead
                      key={h.id}
                      scope="col"
                      aria-sort={
                        sorted === "asc"
                          ? "ascending"
                          : sorted === "desc"
                            ? "descending"
                            : undefined
                      }
                      className={cn(
                        "h-10 px-4 text-sm font-medium text-muted-foreground max-sm:px-3",
                        metaClass(meta),
                      )}
                    >
                      {h.isPlaceholder ? null : h.column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={h.column.getToggleSortingHandler()}
                          className={cn(
                            "-ml-2 inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            meta?.numeric && "-mr-2 ml-0",
                          )}
                        >
                          {flexRender(
                            h.column.columnDef.header,
                            h.getContext(),
                          )}
                          {sorted === "asc" ? (
                            <ArrowUp
                              className="size-3.5 text-foreground"
                              aria-hidden
                            />
                          ) : sorted === "desc" ? (
                            <ArrowDown
                              className="size-3.5 text-foreground"
                              aria-hidden
                            />
                          ) : (
                            <ChevronsUpDown
                              className="size-3.5 text-muted-foreground/60"
                              aria-hidden
                            />
                          )}
                        </button>
                      ) : (
                        flexRender(h.column.columnDef.header, h.getContext())
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {loading && !rows.length ? (
              Array.from({ length: 5 }, (_, i) => (
                <TableRow key={i} className="hover:bg-transparent">
                  <TableCell colSpan={columns.length} className="px-4 py-2.5">
                    {i === 0 && <span className="sr-only">Loading</span>}
                    <Skeleton className="h-9 w-full" aria-hidden />
                  </TableCell>
                </TableRow>
              ))
            ) : rows.length ? (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-row-id={row.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={rowLabel?.(row.original)}
                  className={cn(
                    onRowClick &&
                      "cursor-pointer focus-visible:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  )}
                  onClick={onRowClick ? () => open(row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            open(row);
                          }
                        }
                      : undefined
                  }
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        "px-4 py-2.5 text-body whitespace-normal max-sm:px-3",
                        metaClass(cell.column.columnDef.meta),
                      )}
                    >
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={columns.length}
                  className="py-12 text-center whitespace-normal text-muted-foreground"
                >
                  {noResults ?? "Nothing matches."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {total > 0 && (first > 1 || canNext) && (
        <div className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm text-muted-foreground">
          <span className="tabular-nums">
            Showing {first} to {last} of {total}
            {hasMore ? " loaded" : ""}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void next()}
              disabled={!canNext || more}
            >
              {more ? "Loading…" : "Next"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
