import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { type ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/data-table/data-table';

interface TestRow {
  id: string;
  name: string;
  status: string;
}

const columns: ColumnDef<TestRow, unknown>[] = [
  { accessorKey: 'id', header: 'ID', enableSorting: true },
  { accessorKey: 'name', header: 'Nombre', enableSorting: true },
  { accessorKey: 'status', header: 'Estado' },
];

const testData: TestRow[] = [
  { id: '1', name: 'Alpha', status: 'ACTIVE' },
  { id: '2', name: 'Beta', status: 'INACTIVE' },
  { id: '3', name: 'Gamma', status: 'ACTIVE' },
];

describe('DataTable', () => {
  it('renders all rows', () => {
    render(<DataTable columns={columns} data={testData} />);

    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.getByText('Gamma')).toBeInTheDocument();
  });

  it('renders column headers', () => {
    render(<DataTable columns={columns} data={testData} />);

    expect(screen.getByText('ID')).toBeInTheDocument();
    expect(screen.getByText('Nombre')).toBeInTheDocument();
    expect(screen.getByText('Estado')).toBeInTheDocument();
  });

  it('shows empty state when no data', () => {
    render(<DataTable columns={columns} data={[]} />);

    expect(screen.getByText('Sin resultados')).toBeInTheDocument();
  });

  it('shows loading state', () => {
    render(<DataTable columns={columns} data={[]} isLoading />);

    expect(screen.getByText('Cargando...')).toBeInTheDocument();
  });

  it('calls onSort when header clicked', async () => {
    const onSort = vi.fn();
    render(<DataTable columns={columns} data={testData} onSort={onSort} />);

    // Click the sortable "ID" header button
    const sortButton = screen.getByLabelText('Ordenar por ID');
    await userEvent.click(sortButton);

    expect(onSort).toHaveBeenCalledWith('id', 'asc');
  });

  it('calls onFilter when search input changes', async () => {
    const onFilter = vi.fn();
    render(<DataTable columns={columns} data={testData} onFilter={onFilter} />);

    const searchInput = screen.getByLabelText('Buscar en tabla');
    await userEvent.type(searchInput, 'test');

    expect(onFilter).toHaveBeenCalled();
  });

  it('shows pagination controls when multiple pages', () => {
    const onPageChange = vi.fn();
    render(
      <DataTable
        columns={columns}
        data={testData}
        totalPages={5}
        currentPage={2}
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByText('Página 2 de 5')).toBeInTheDocument();
  });

  it('disables prev button on first page', () => {
    render(
      <DataTable
        columns={columns}
        data={testData}
        totalPages={3}
        currentPage={1}
        onPageChange={vi.fn()}
      />,
    );

    const prevButton = screen.getByLabelText('Página anterior');
    expect(prevButton).toBeDisabled();
  });

  it('disables next button on last page', () => {
    render(
      <DataTable
        columns={columns}
        data={testData}
        totalPages={3}
        currentPage={3}
        onPageChange={vi.fn()}
      />,
    );

    const nextButton = screen.getByLabelText('Página siguiente');
    expect(nextButton).toBeDisabled();
  });

  it('calls onPageChange when navigating', async () => {
    const onPageChange = vi.fn();
    render(
      <DataTable
        columns={columns}
        data={testData}
        totalPages={5}
        currentPage={2}
        onPageChange={onPageChange}
      />,
    );

    await userEvent.click(screen.getByLabelText('Página siguiente'));
    expect(onPageChange).toHaveBeenCalledWith(3);

    await userEvent.click(screen.getByLabelText('Página anterior'));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });
});
